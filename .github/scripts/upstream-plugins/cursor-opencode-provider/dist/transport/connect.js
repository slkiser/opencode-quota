import { CURSOR_API_HOST, CONNECT_PROTOCOL_VERSION, SERVER_CONFIG_PATH } from "../shared.js";
import { decodeFramePayload, encodeFrame, encodeGzipFrame, FLAG_END_STREAM, streamFrames } from "../protocol/framing.js";
import { createCursorChecksumHeader } from "../protocol/checksum.js";
import { getDeviceIds } from "../protocol/device-id.js";
import { resolveClientVersion } from "../protocol/client-version.js";
import { errorMessage, trace, traceVerbose } from "../debug.js";
import { CursorLocalCancellationError, CursorProtocolError, CursorTransportError, cursorGrpcError, cursorHttpError, errorCode, CursorProviderError, } from "../errors.js";
import { withAbortDeadline } from "../deadline.js";
import { processShared } from "../process-shared.js";
import http2 from "node:http2";
import { openProxiedTlsSocket, proxyEndpoint, resolveHttpsProxyUrl } from "./https-proxy.js";
const API_BASE = `https://${CURSOR_API_HOST}`;
const DEFAULT_UNARY_TIMEOUT_MS = 5_000;
const MAX_TIMER_MS = 2_147_483_647;
function unaryTimeoutMs(operation, value) {
    const timeoutMs = value ?? DEFAULT_UNARY_TIMEOUT_MS;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMER_MS) {
        throw new CursorProtocolError(`${operation} timeout must be a positive integer no greater than ${MAX_TIMER_MS}`, { code: "CURSOR_INVALID_TIMEOUT" });
    }
    return timeoutMs;
}
async function withUnaryDeadline(operation, timeoutMs, timeoutCode, run) {
    return withAbortDeadline(timeoutMs, () => new CursorTransportError(`${operation} timed out after ${timeoutMs}ms`, {
        transient: true,
        replaySafe: true,
        code: timeoutCode,
    }), run);
}
function resolveApiBaseURL(options) {
    return new URL(options.apiBaseURL ?? options.baseURL ?? API_BASE).origin;
}
trace("connect.ts module loaded");
export function buildBaseHeaders(token, clientVersion, extra) {
    const { machineId, macMachineId } = getDeviceIds();
    const headers = {
        authorization: `Bearer ${token}`,
        "connect-protocol-version": CONNECT_PROTOCOL_VERSION,
        "x-cursor-client-type": "cli",
        "x-cursor-client-version": clientVersion,
        "x-cursor-checksum": createCursorChecksumHeader(machineId, macMachineId),
        "x-ghost-mode": "true",
        ...extra,
    };
    for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === "x-request-id")
            delete headers[key];
    }
    headers["x-request-id"] = crypto.randomUUID();
    return headers;
}
/** One Connect unary call with a JSON body on `apiBaseURL`, read-only and replay-safe. */
async function unaryJson(servicePath, operation, timeoutCode, token, body, options) {
    const url = `${resolveApiBaseURL(options)}/${servicePath}`;
    const timeoutMs = unaryTimeoutMs(operation, options.timeoutMs);
    return withUnaryDeadline(operation, timeoutMs, timeoutCode, async (deadline) => {
        const signal = options.signal ? AbortSignal.any([deadline, options.signal]) : deadline;
        const clientVersion = await resolveClientVersion();
        const headers = buildBaseHeaders(token, clientVersion, options.headers);
        let res;
        try {
            res = await fetch(url, {
                method: "POST",
                headers: {
                    ...headers,
                    "content-type": "application/json",
                    accept: "application/json",
                },
                body: JSON.stringify(body),
                signal,
            });
        }
        catch (cause) {
            throw new CursorTransportError(`${operation} network request failed`, {
                transient: true,
                replaySafe: true,
                code: errorCode(cause),
                cause,
            });
        }
        if (!res.ok) {
            throw await cursorHttpResponseError(`${operation} failed:`, res);
        }
        try {
            return (await res.json());
        }
        catch (cause) {
            throw new CursorProtocolError(`${operation} returned malformed JSON`, { cause });
        }
    });
}
export async function unaryAvailableModels(token, options = {}) {
    return unaryJson("aiserver.v1.AiService/AvailableModels", "AvailableModels", "CURSOR_AVAILABLE_MODELS_TIMEOUT", token, 
    // Request parameterized effort/context/fast variants like Cursor IDE.
    {
        includeLongContextModels: true,
        useModelParameters: true,
        useCloudAgentEffortModes: true,
    }, options);
}
export async function unaryDashboard(method, token, options = {}, body = {}) {
    return unaryJson(`aiserver.v1.DashboardService/${method}`, method, "CURSOR_DASHBOARD_TIMEOUT", token, body, options);
}
// ── Unary (GetServerConfig) ──
/**
 * Cursor Run stream hosts from GetServerConfig / agentBaseURL.
 * Any HTTPS subdomain of cursor.sh is accepted — hostnames vary
 * (agentn.*, agent.*, agent-gcpp-*, api5 / api5lat, …) and may change.
 */
export function isAllowedAgentHost(hostname) {
    return /^([a-z0-9-]+\.)+cursor\.sh$/i.test(hostname);
}
/**
 * Normalize a GetServerConfig agent URL to an https origin.
 * Returns null for missing, malformed, non-https, or non-*.cursor.sh hosts.
 */
export function normalizeAgentRunOrigin(raw) {
    if (raw === undefined || raw === null)
        return null;
    const trimmed = String(raw).trim();
    if (!trimmed)
        return null;
    try {
        const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
        const parsed = new URL(withScheme);
        if (parsed.protocol !== "https:")
            return null;
        if (parsed.username || parsed.password)
            return null;
        if (!isAllowedAgentHost(parsed.hostname))
            return null;
        return parsed.origin;
    }
    catch {
        return null;
    }
}
/**
 * Fetch the Cursor server config (a Connect unary RPC on the API host) and
 * return the `agentUrlConfig.agentnUrl` field — the region-specific Run stream
 * origin the server routes this account/team to (e.g. `agentn.us.api5.cursor.sh`).
 *
 * Region-routed accounts can be silently rejected by the wrong regional host, so
 * this lookup fails closed instead of substituting any host on error. Any
 * authoritative `*.cursor.sh` origin from GetServerConfig is accepted.
 */
export async function fetchAgentUrl(token, options = {}) {
    const base = resolveApiBaseURL(options);
    const url = `${base}${SERVER_CONFIG_PATH}`;
    const timeoutMs = unaryTimeoutMs("GetServerConfig", options.timeoutMs);
    return withUnaryDeadline("GetServerConfig", timeoutMs, "CURSOR_AGENT_URL_TIMEOUT", async (signal) => {
        const clientVersion = await resolveClientVersion();
        // Match Cursor CLI: GetServerConfig uses base headers only — session headers belong on Run.
        const headers = buildBaseHeaders(token, clientVersion);
        trace(`GetServerConfig POST ${url}`);
        let res;
        try {
            res = await fetch(url, {
                method: "POST",
                headers: {
                    ...headers,
                    "content-type": "application/json",
                    accept: "application/json",
                },
                body: JSON.stringify({ telem_enabled: options.telemetryEnabled ?? false }),
                signal,
            });
        }
        catch (cause) {
            throw new CursorTransportError("GetServerConfig network request failed", {
                transient: true,
                replaySafe: true,
                code: errorCode(cause),
                cause,
            });
        }
        if (!res.ok) {
            throw await cursorHttpResponseError("GetServerConfig failed:", res);
        }
        let body;
        try {
            body = (await res.json());
        }
        catch (cause) {
            throw new CursorProtocolError("GetServerConfig returned malformed JSON", { cause });
        }
        const cfg = body.agentUrlConfig;
        const raw = cfg?.agentnUrl || cfg?.agentUrl;
        const normalized = normalizeAgentRunOrigin(raw);
        trace(`GetServerConfig reply: agentnUrl=${cfg?.agentnUrl ?? "<missing>"} ` +
            `agentUrl=${cfg?.agentUrl ?? "<missing>"} → ${normalized ?? "<invalid>"}`);
        if (!normalized) {
            throw new CursorProtocolError(raw
                ? "GetServerConfig returned an invalid Cursor agent URL"
                : "GetServerConfig response missing agentUrlConfig.agentnUrl");
        }
        return normalized;
    });
}
// ── Bidi (Run stream) ──
// Cursor CLI sends Run messages with connect-es `sendCompression: gzip` and its default `compressMinBytes`.
export const RUN_COMPRESS_MIN_BYTES = 1024;
// Origins that refused a gzip Run; their later Runs go uncompressed for the rest of the process.
const uncompressedRunOrigins = processShared("connect.uncompressed-run-origins.v1", () => new Set());
/**
 * Cursor could not take a gzip-compressed Run: HTTP 415, `unimplemented` (how Connect and gRPC
 * refuse an unsupported encoding), or `invalid_argument`/`internal` naming the compression.
 */
export function isCompressionRejection(status) {
    if (status.httpStatus === 415)
        return true;
    const code = status.code?.toLowerCase().replaceAll("-", "_");
    if (code === "unimplemented" || code === "12")
        return true;
    return (code === "invalid_argument" || code === "internal" || code === "3" || code === "13")
        && /compress|gzip|encoding/i.test(status.message ?? "");
}
function endStreamStatus(frame) {
    try {
        const { error } = JSON.parse(new TextDecoder().decode(decodeFramePayload(frame)));
        return {
            code: typeof error?.code === "string" ? error.code : undefined,
            message: typeof error?.message === "string" ? error.message : undefined,
        };
    }
    catch {
        return {};
    }
}
const gzipRunFrame = (msg) => encodeGzipFrame(msg).catch((cause) => {
    trace(`Run compression: gzip failed (${cause instanceof Error ? cause.message : String(cause)}); sending the message uncompressed`);
    return encodeFrame(0x00, msg);
});
const compressedAhead = new WeakMap();
/**
 * Compress a Run's opening request before its stream opens. The stream then writes it at once, so a refusal
 * or HTTP error can only arrive after it went out and still reaches the registered Run.
 */
export async function compressRunRequestAhead(request) {
    if (request.length >= RUN_COMPRESS_MIN_BYTES && !compressedAhead.has(request)) {
        compressedAhead.set(request, await gzipRunFrame(request));
    }
}
export function resetRunCompressionForTests(...uncompressedOrigins) {
    uncompressedRunOrigins.clear();
    for (const origin of uncompressedOrigins)
        uncompressedRunOrigins.add(origin);
}
export class CursorRunInterruptedError extends CursorTransportError {
    constructor(message = "Cursor Run ended before turn_ended", options) {
        super(message, {
            transient: true,
            replaySafe: true,
            cause: options?.cause,
            code: options?.cause === undefined ? "CURSOR_STREAM_CLOSED_EARLY" : undefined,
        });
        this.name = "CursorRunInterruptedError";
    }
}
export function cursorRunTerminationError(input) {
    const headers = input.responseHeaders ?? {};
    const trailers = input.responseTrailers ?? {};
    if (input.streamError) {
        return new CursorRunInterruptedError(`Cursor Run transport interrupted: ${input.streamError.message}`, { cause: input.streamError });
    }
    if (input.responseStatus !== 0 && input.responseStatus !== 200) {
        return cursorRunHttpError(input.responseStatus, headers);
    }
    const grpcStatus = trailers["grpc-status"] ?? headers["grpc-status"];
    if (grpcStatus !== undefined && String(grpcStatus) !== "0") {
        return cursorRunGrpcError(String(grpcStatus), headers, trailers);
    }
    return new CursorRunInterruptedError();
}
function withErrorMessageSuffix(error, suffix) {
    if (suffix)
        error.message += suffix;
    return error;
}
async function cursorHttpResponseError(operation, res) {
    const text = await res.text().catch(() => "");
    return withErrorMessageSuffix(cursorHttpError(operation, res.status), `${res.statusText ? ` ${res.statusText}` : ""}${text ? ` - ${text.slice(0, 200)}` : ""}`);
}
function cursorRunHttpError(statusCode, headers) {
    return withErrorMessageSuffix(cursorHttpError("Cursor Run failed by remote:", statusCode), ` ${JSON.stringify(stripPseudo(headers))}`);
}
function cursorRunGrpcError(grpcStatus, headers, trailers) {
    const message = trailers["grpc-message"] ?? headers["grpc-message"];
    return withErrorMessageSuffix(cursorGrpcError("Cursor Run failed by remote:", grpcStatus), message === undefined ? "" : `: ${message}`);
}
// Cache http2 sessions keyed by origin so a custom baseURL never reuses a
// connection opened to the default agent host — and vice versa.
const _http2Sessions = new Map();
const _http2SessionCreatedAt = new WeakMap();
const _http2SessionLastInboundAt = new WeakMap();
const _http2SessionGoawayLastStreamId = new WeakMap();
// The socket ended or closed, or the session failed: not set by a graceful close() of its own.
const _http2SessionTransportLost = new WeakSet();
// Opened through HTTPS_PROXY. Cursor CLI sends a request on such a connection without a ping.
const _http2SessionProxied = new WeakSet();
const _http2SessionListenerCleanup = new WeakMap();
// As in Cursor CLI's transport (@connectrpc/connect-node 1.6.1
// Http2SessionManager), a cached session keeps the process alive only while a
// Run stream or a reuse ping is live on it: unref'd once connected, ref'd while
// it holds one. A Run held open on a pending exec keeps its stream, so it stays
// ref'd; an idle session would otherwise stop a headless host from exiting.
const _http2SessionHolds = new WeakMap();
// Validation and connect work for the same origin shares one Promise.
const _http2Connecting = new Map();
// Bound the time we'll wait for the initial connect. Without this, a dead or
// unreachable host (DNS failure, network partition) hangs the provider forever
// because the 'connect' / 'error' event may never fire.
const CONNECT_TIMEOUT_MS = 15_000;
const DEFAULT_SESSION_PING_TIMEOUT_MS = 5_000;
const DEFAULT_READ_IDLE_MS = 120_000;
export const HTTP2_SESSION_MAX_AGE_MS = 15 * 60_000;
// Cursor CLI pings a direct agent connection before use only after 10 s without a response or ping reply.
export const HTTP2_SESSION_LIVE_WINDOW_MS = 10_000;
// Every Run shares one session per origin. Node and Bun count its unsent bytes
// against maxSessionMemory (10 MB by default) and, once over it, fail every new
// stream with ENHANCE_YOUR_CALM (Bun before sending it, Node by refusing its
// response headers); Node also fails a single write over it while the uplink
// holds the bytes back. Run requests and KV replies run to many megabytes, and
// the provider holds those bytes anyway, so the limit only adds a failure.
// 256 MB clears the 100 MiB checkpoint transfer budget with room to spare.
// Cursor CLI's transport sets no maxSessionMemory, so it keeps the default (#76).
const RUN_SESSION_OPTIONS = { maxSessionMemory: 256 };
export function shouldReuseHttp2Session(state, createdAt, now = Date.now()) {
    return !state.destroyed && !state.closed && now - createdAt < HTTP2_SESSION_MAX_AGE_MS;
}
/** Whether a session that last received data at `lastInboundAt` can skip its health-check ping. */
export function receivedRecently(lastInboundAt, now = Date.now()) {
    if (lastInboundAt === undefined)
        return false;
    const idleMs = now - lastInboundAt;
    return idleMs >= 0 && idleMs < HTTP2_SESSION_LIVE_WINDOW_MS;
}
// Wall-clock time on purpose: a machine that slept counts the sleep as idle time.
function noteSessionInbound(session) {
    _http2SessionLastInboundAt.set(session, Date.now());
}
let _testConnection;
/** Test hook: open direct (non-proxy) Run connections over the given socket instead of TLS. */
export function routeHttp2ConnectionsForTests(createConnection) {
    _testConnection = createConnection;
}
/** Resolve the HTTP/2 connect origin for a Run stream (exported for tests). */
export function resolveAgentOrigin(baseURL) {
    const origin = normalizeAgentRunOrigin(baseURL);
    if (!origin) {
        throw new CursorProtocolError("Cursor Run stream requires an allowlisted Cursor agent base URL");
    }
    return origin;
}
function dropSession(origin, session) {
    if (_http2Sessions.get(origin) === session)
        _http2Sessions.delete(origin);
}
/**
 * Stop offering `session` for new Runs and close it so in-flight streams can
 * drain. Used by age rotation and a failed reuse ping — never
 * `destroy()`, which would abort every sibling Run multiplexed on the session
 * mid-output (those Runs cannot be replayed after visible activity).
 */
function retireCachedSession(origin, session) {
    dropSession(origin, session);
    try {
        session.close();
    }
    catch { /* already closed */ }
}
function holdHttp2Session(session) {
    const holds = _http2SessionHolds.get(session) ?? 0;
    _http2SessionHolds.set(session, holds + 1);
    if (holds === 0)
        session.ref();
}
function releaseHttp2Session(session) {
    const holds = (_http2SessionHolds.get(session) ?? 0) - 1;
    if (holds > 0) {
        _http2SessionHolds.set(session, holds);
        return;
    }
    _http2SessionHolds.delete(session);
    if (!session.destroyed)
        session.unref();
}
/** Offer a connected session for new Runs; it stays unref'd until one holds it. */
function cacheReadySession(origin, session) {
    if (!_http2SessionHolds.has(session))
        session.unref();
    _http2SessionCreatedAt.set(session, Date.now());
    _http2Sessions.set(origin, session);
}
/** Test cleanup for local HTTP/2 fixtures; production sessions stay process-cached. */
export function closeCachedHttp2SessionsForTests() {
    for (const session of _http2Sessions.values()) {
        _http2SessionListenerCleanup.get(session)?.();
        try {
            session.destroy();
        }
        catch { /* already closed */ }
    }
    _http2Sessions.clear();
    _http2Connecting.clear();
}
function timeoutMs(name, value, fallback) {
    const resolved = value ?? fallback;
    if (!Number.isSafeInteger(resolved) || resolved <= 0 || resolved > MAX_TIMER_MS) {
        throw new CursorProtocolError(`${name} must be a positive integer no greater than ${MAX_TIMER_MS}`);
    }
    return resolved;
}
function toTransportError(value, fallback) {
    if (value instanceof CursorTransportError)
        return value;
    return new CursorTransportError(fallback, {
        transient: true,
        replaySafe: true,
        code: errorCode(value),
        cause: value,
    });
}
function installSessionInvalidation(origin, session) {
    const socket = session.socket;
    let cleaned = false;
    let removeSocketListeners;
    const cleanup = () => {
        if (cleaned)
            return;
        cleaned = true;
        session.removeListener("close", onSessionClose);
        session.removeListener("goaway", onSessionGoaway);
        session.removeListener("error", onSessionError);
        removeSocketListeners?.();
        removeSocketListeners = undefined;
        _http2SessionListenerCleanup.delete(session);
    };
    const onSessionClose = () => {
        trace(`h2 session closed: origin=${origin}`);
        dropSession(origin, session);
        cleanup();
    };
    const onSessionGoaway = (errorCode, lastStreamID) => {
        trace(`h2 session GOAWAY: origin=${origin} errorCode=${errorCode} lastStreamID=${lastStreamID}`);
        _http2SessionGoawayLastStreamId.set(session, lastStreamID);
        // Existing streams may drain, but future Runs must use a fresh session.
        dropSession(origin, session);
    };
    const onSessionError = (error) => {
        trace(`h2 session error: origin=${origin} err=${error.message}`);
        _http2SessionTransportLost.add(session);
        dropSession(origin, session);
    };
    const onSocketEnd = () => {
        trace(`h2 socket ended: origin=${origin}`);
        _http2SessionTransportLost.add(session);
        dropSession(origin, session);
    };
    const onSocketClose = () => {
        trace(`h2 socket closed: origin=${origin}`);
        _http2SessionTransportLost.add(session);
        dropSession(origin, session);
    };
    session.once("close", onSessionClose);
    session.on("goaway", onSessionGoaway);
    // Keep an error listener until close so teardown errors cannot become an
    // unhandled EventEmitter error.
    session.on("error", onSessionError);
    if (socket) {
        socket.once("end", onSocketEnd);
        socket.once("close", onSocketClose);
        // Http2Session.socket is a lifecycle-bound proxy. Looking up methods after
        // detach throws ERR_HTTP2_SOCKET_UNBOUND, so bind removers while attached.
        const removeEndListener = socket.removeListener.bind(socket, "end", onSocketEnd);
        const removeCloseListener = socket.removeListener.bind(socket, "close", onSocketClose);
        removeSocketListeners = () => {
            try {
                removeEndListener();
            }
            catch { /* teardown is best-effort */ }
            try {
                removeCloseListener();
            }
            catch { /* teardown is best-effort */ }
        };
    }
    _http2SessionListenerCleanup.set(session, cleanup);
}
/** Node-runtime regression hook; production callers use getSession(). */
export function installSessionInvalidationForTests(origin, session) {
    installSessionInvalidation(origin, session);
}
/** Node-runtime regression hook: cache a connected local session for `origin`. */
export function cacheHttp2SessionForTests(origin, session) {
    // Tests re-cache one client per turn; replace its listeners rather than stack them.
    _http2SessionListenerCleanup.get(session)?.();
    installSessionInvalidation(origin, session);
    cacheReadySession(origin, session);
}
function invalidateSession(origin, session) {
    dropSession(origin, session);
    _http2SessionListenerCleanup.get(session)?.();
    try {
        session.destroy();
    }
    catch { /* already closed */ }
}
function validateCachedSession(session, pingTimeoutMs) {
    if (session.destroyed || session.closed) {
        return Promise.reject(new CursorTransportError("Cursor HTTP/2 cached session is already closed"));
    }
    return new Promise((resolve, reject) => {
        let settled = false;
        const finish = (error) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            session.removeListener("close", onClosed);
            session.removeListener("goaway", onGoaway);
            session.removeListener("error", onError);
            if (error)
                reject(error);
            else
                resolve();
        };
        const onClosed = () => finish(new CursorTransportError("Cursor HTTP/2 cached session closed during ping"));
        const onGoaway = () => finish(new CursorTransportError("Cursor HTTP/2 cached session received GOAWAY during ping"));
        const onError = (error) => finish(toTransportError(error, "Cursor HTTP/2 cached session ping failed"));
        const timer = setTimeout(() => {
            finish(new CursorTransportError(`Cursor HTTP/2 cached session ping timed out after ${pingTimeoutMs}ms`));
        }, pingTimeoutMs);
        timer.unref?.();
        session.once("close", onClosed);
        session.once("goaway", onGoaway);
        session.once("error", onError);
        try {
            const accepted = session.ping((error) => {
                if (error)
                    finish(toTransportError(error, "Cursor HTTP/2 cached session ping failed"));
                else
                    finish();
            });
            if (!accepted)
                finish(new CursorTransportError("Cursor HTTP/2 cached session refused a health-check ping"));
        }
        catch (error) {
            finish(toTransportError(error, "Cursor HTTP/2 cached session ping failed"));
        }
    });
}
function connectSession(origin) {
    return new Promise((resolve, reject) => {
        let settled = false;
        let session;
        let tunnelSocket;
        const abort = new AbortController();
        const clearConnectTimer = () => {
            clearTimeout(timer);
        };
        const detachSessionListeners = () => {
            if (!session)
                return;
            session.removeListener("error", onError);
            session.removeListener("close", onClose);
            session.removeListener("connect", onConnect);
        };
        const destroyTunnel = () => {
            try {
                tunnelSocket?.destroy();
            }
            catch { /* ignore */ }
            tunnelSocket = undefined;
        };
        const fail = (error) => {
            if (settled)
                return;
            settled = true;
            clearConnectTimer();
            try {
                abort.abort(error);
            }
            catch { /* ignore */ }
            detachSessionListeners();
            if (session) {
                dropSession(origin, session);
                try {
                    session.destroy();
                }
                catch { /* ignore */ }
            }
            destroyTunnel();
            reject(error);
        };
        const onError = (error) => fail(toTransportError(error, "Cursor HTTP/2 connection failed"));
        const onClose = () => fail(new CursorTransportError(`HTTP/2 connection to ${origin} closed before connecting`));
        const onConnect = () => {
            if (settled || !session)
                return;
            settled = true;
            clearConnectTimer();
            detachSessionListeners();
            installSessionInvalidation(origin, session);
            if (session.destroyed || session.closed) {
                const error = new CursorTransportError(`HTTP/2 connection to ${origin} closed while connecting`);
                invalidateSession(origin, session);
                destroyTunnel();
                reject(error);
                return;
            }
            // The TLS socket (if any) is owned by the HTTP/2 session from here on.
            if (tunnelSocket)
                _http2SessionProxied.add(session);
            tunnelSocket = undefined;
            noteSessionInbound(session);
            cacheReadySession(origin, session);
            trace(`h2 session connected: origin=${origin}`);
            resolve(session);
        };
        const timer = setTimeout(() => {
            fail(new CursorTransportError(`HTTP/2 connect to ${origin} timed out after ${CONNECT_TIMEOUT_MS}ms`));
        }, CONNECT_TIMEOUT_MS);
        timer.unref?.();
        void (async () => {
            try {
                const { hostname, port: originPort } = new URL(origin);
                const targetPort = originPort ? Number(originPort) : 443;
                const proxy = resolveHttpsProxyUrl(hostname, process.env, targetPort);
                if (proxy) {
                    const endpoint = proxyEndpoint(proxy);
                    trace(`h2 connect via HTTPS proxy: origin=${origin} proxy=${endpoint.host}:${endpoint.port}`);
                    const tlsSocket = await openProxiedTlsSocket({
                        proxy,
                        targetHost: hostname,
                        targetPort,
                        signal: abort.signal,
                    });
                    if (settled) {
                        try {
                            tlsSocket.destroy();
                        }
                        catch { /* ignore */ }
                        return;
                    }
                    tunnelSocket = tlsSocket;
                    session = http2.connect(origin, {
                        ...RUN_SESSION_OPTIONS,
                        createConnection: () => tlsSocket,
                    });
                }
                else if (_testConnection) {
                    const createTestConnection = _testConnection;
                    session = http2.connect(origin, {
                        ...RUN_SESSION_OPTIONS,
                        createConnection: () => createTestConnection(origin),
                    });
                }
                else {
                    session = http2.connect(origin, RUN_SESSION_OPTIONS);
                }
                if (settled) {
                    try {
                        session.destroy();
                    }
                    catch { /* ignore */ }
                    destroyTunnel();
                    return;
                }
                session.on("error", onError);
                session.once("close", onClose);
                session.once("connect", onConnect);
            }
            catch (error) {
                fail(toTransportError(error, "Cursor HTTP/2 connection failed"));
            }
        })();
    });
}
export function getSession(baseURL, options = {}) {
    return acquireSession(baseURL, options).then((lease) => lease.session);
}
function acquireSession(baseURL, options) {
    const origin = resolveAgentOrigin(baseURL);
    const pingTimeoutMs = timeoutMs("Cursor provider pingTimeoutMs", options.pingTimeoutMs, DEFAULT_SESSION_PING_TIMEOUT_MS);
    const inflight = _http2Connecting.get(origin);
    if (inflight)
        return inflight.then((session) => ({ session, verified: true }));
    // As in Cursor CLI: a proxy connection is never pinged before a request, and a direct one only
    // once it has received nothing for the live window.
    const cached = _http2Sessions.get(origin);
    if (cached
        && !options.verify
        && shouldReuseHttp2Session(cached, _http2SessionCreatedAt.get(cached) ?? 0)) {
        const lastInboundAt = _http2SessionLastInboundAt.get(cached);
        const proxied = _http2SessionProxied.has(cached);
        if (proxied || receivedRecently(lastInboundAt)) {
            trace(`h2 cached session reused without ping: origin=${origin} ` +
                (proxied ? "proxied" : `idleMs=${Date.now() - lastInboundAt}`));
            return Promise.resolve({ session: cached, verified: false });
        }
    }
    const promise = (async () => {
        const existing = _http2Sessions.get(origin);
        if (existing) {
            const createdAt = _http2SessionCreatedAt.get(existing) ?? 0;
            if (!shouldReuseHttp2Session(existing, createdAt)) {
                trace(`h2 session rotate: origin=${origin} ageMs=${Math.max(0, Date.now() - createdAt)}`);
                retireCachedSession(origin, existing);
            }
            else {
                try {
                    holdHttp2Session(existing);
                    try {
                        await validateCachedSession(existing, pingTimeoutMs);
                    }
                    finally {
                        releaseHttp2Session(existing);
                    }
                    if (_http2Sessions.get(origin) === existing && !existing.destroyed && !existing.closed) {
                        trace(`h2 cached session ping ok: origin=${origin}`);
                        noteSessionInbound(existing);
                        return existing;
                    }
                }
                catch (error) {
                    // Sibling Runs may still be streaming on this session; destroy() would
                    // abort them mid-output, where they cannot be replayed.
                    trace(`h2 cached session ping failed: origin=${origin} err=${error.message}`);
                    retireCachedSession(origin, existing);
                }
            }
        }
        return connectSession(origin);
    })();
    _http2Connecting.set(origin, promise);
    const cleanup = () => {
        if (_http2Connecting.get(origin) === promise)
            _http2Connecting.delete(origin);
    };
    promise.then(cleanup, cleanup);
    return promise.then((session) => ({ session, verified: true }));
}
/** Process-wide order in which Run frames came off the network, before any reader takes them. */
const frameArrivals = new WeakMap();
let lastArrival = 0;
export function frameArrival(frame) {
    return frameArrivals.get(frame);
}
export function lastFrameArrival() {
    return lastArrival;
}
export function recordFrameArrivalForTests(frame) {
    const arrival = ++lastArrival;
    frameArrivals.set(frame, arrival);
    return arrival;
}
export async function bidiRunStream(token, options) {
    const origin = resolveAgentOrigin(options.baseURL);
    const readIdleMs = timeoutMs("Cursor provider readIdleMs", options.readIdleMs, DEFAULT_READ_IDLE_MS);
    const sessionOptions = { pingTimeoutMs: options.pingTimeoutMs, verify: options.verifiedConnection };
    const [lease, clientVersion] = await Promise.all([
        acquireSession(options.baseURL, sessionOptions),
        resolveClientVersion(),
    ]);
    const compress = !uncompressedRunOrigins.has(origin);
    let compressionRejected = false;
    const noteCompressionStatus = (status) => {
        if (!compress || compressionRejected || !isCompressionRejection(status))
            return;
        compressionRejected = true;
        uncompressedRunOrigins.add(origin);
        trace(`Run compression: Cursor refused a gzip Run ${JSON.stringify(status)}; later Runs to ${origin} go uncompressed`);
    };
    const noteCompressionHeaders = (h) => {
        const grpcStatus = h["grpc-status"];
        const grpcMessage = h["grpc-message"];
        noteCompressionStatus({
            httpStatus: h[":status"] === undefined ? undefined : Number(h[":status"]),
            code: grpcStatus === undefined ? undefined : String(grpcStatus),
            message: grpcMessage === undefined ? undefined : String(grpcMessage),
        });
    };
    const headers = {
        ...buildBaseHeaders(token, clientVersion, options.headers),
        ":method": "POST",
        ":path": "/agent.v1.AgentService/Run",
        "content-type": "application/connect+proto",
        // decodeFramePayload only inflates gzip.
        "connect-accept-encoding": "gzip",
        ...(compress ? { "connect-content-encoding": "gzip" } : {}),
        // The CLI's streaming interceptor sets this on the bidi Run stream
        // (decompiled client.ts:1190). Without it Cursor may treat the stream as
        // non-streaming.
        "x-cursor-streaming": "true",
        "user-agent": "connect-es/1.6.1",
    };
    let session = lease.session;
    const openStream = () => {
        const opened = session.request(headers, { endStream: false });
        holdHttp2Session(session);
        return opened;
    };
    // A Run on a connection reused without its ping keeps the frames it wrote until Cursor answers,
    // so it can go out once more on a new connection if that one turns out dead.
    let unanswered = lease.verified ? undefined : [];
    // Frames written while that new connection opens.
    let resending;
    const resendListeners = new Set();
    let streamGeneration = 0;
    // Set at the stream's first terminal event: Node and Bun destroy a closed session (this Run's own
    // close, a GOAWAY, rotation or a failed ping) once its last stream ends, even one Cursor cancelled.
    let connectionLost = false;
    // Read at the stream's terminal events too: Bun no longer reports the refusal once the session closed.
    let refusedByCursor = false;
    let streamCloseSeen = false;
    // The Run cannot go out again from here, so its replacement connection is pinged if reused.
    const resendSessionOptions = { ...sessionOptions, verify: true };
    let stream;
    try {
        stream = openStream();
    }
    catch (error) {
        if (!unanswered)
            throw error;
        trace(`h2 Run stream did not open on a session reused without ping (${errorMessage(error)}) — reconnecting`);
        retireCachedSession(origin, session);
        unanswered = undefined;
        session = await getSession(options.baseURL, resendSessionOptions);
        stream = openStream();
    }
    let writable = true;
    let locallyClosed = false;
    let remotelyClosed = false;
    let backpressured = false;
    let responseStatus = 0;
    let responseHeaders = {};
    let responseTrailers = {};
    let rawStreamError;
    let streamFailure = null;
    let terminalEvent;
    let terminalSettlementScheduled = false;
    const terminalListeners = new Set();
    const inboundFrames = [];
    const pendingChunks = [];
    let inboundEnded = false;
    let inboundFailure;
    let inboundWaiter;
    let readIdleTimer;
    let inboundReaderStarted = false;
    const abortSignal = options.signal;
    let abortHandler;
    const observedFailure = () => {
        if (streamFailure)
            return streamFailure;
        if (responseStatus !== 0 && responseStatus !== 200) {
            streamFailure = cursorRunHttpError(responseStatus, responseHeaders);
            return streamFailure;
        }
        const grpcStatus = responseTrailers["grpc-status"] ?? responseHeaders["grpc-status"];
        if (grpcStatus !== undefined && String(grpcStatus) !== "0") {
            streamFailure = cursorRunGrpcError(String(grpcStatus), responseHeaders, responseTrailers);
            return streamFailure;
        }
        if (rawStreamError) {
            streamFailure = toTransportError(rawStreamError, "Cursor Run transport interrupted");
            return streamFailure;
        }
        return undefined;
    };
    const drainTerminalError = (event) => {
        if (event.kind === "local-close") {
            return new CursorLocalCancellationError("Cursor Run stream closed locally during drain");
        }
        if (event.kind === "remote-error")
            return event.error;
        return observedFailure() ?? new CursorRunInterruptedError("Cursor Run stream ended before drain");
    };
    const settleTerminal = (event) => {
        if (terminalEvent)
            return;
        terminalEvent = event;
        for (const listener of terminalListeners) {
            try {
                listener(event);
            }
            catch { /* observers cannot destabilize teardown */ }
        }
        terminalListeners.clear();
    };
    const clearReadIdleTimer = () => {
        if (readIdleTimer)
            clearTimeout(readIdleTimer);
        readIdleTimer = undefined;
    };
    const cleanupTerminalResources = () => {
        clearReadIdleTimer();
        if (abortSignal && abortHandler) {
            abortSignal.removeEventListener("abort", abortHandler);
            abortHandler = undefined;
        }
    };
    const finishInbound = (error) => {
        if (error) {
            inboundFailure = error;
            pendingChunks.length = 0;
        }
        else if (!inboundFailure) {
            inboundEnded = true;
        }
        const waiter = inboundWaiter;
        inboundWaiter = undefined;
        if (!waiter)
            return;
        if (inboundFailure)
            waiter.reject(inboundFailure);
        else
            waiter.resolve(undefined);
    };
    const stopInboundReader = () => {
        cleanupTerminalResources();
        if (inboundReaderStarted) {
            stream.removeListener("data", onInboundChunk);
            inboundReaderStarted = false;
        }
    };
    const nextInboundFrame = () => {
        const queued = inboundFrames.shift();
        if (queued)
            return Promise.resolve(queued);
        if (inboundFailure)
            return Promise.reject(inboundFailure);
        if (inboundEnded)
            return Promise.resolve(undefined);
        return new Promise((resolve, reject) => {
            inboundWaiter = { resolve, reject };
        });
    };
    const enqueueFrame = (frame) => {
        const waiter = inboundWaiter;
        inboundWaiter = undefined;
        if (waiter)
            waiter.resolve(frame);
        else
            inboundFrames.push(frame);
    };
    const notifyResend = (resent) => {
        const listeners = [...resendListeners];
        resendListeners.clear();
        for (const listener of listeners)
            listener(resent);
    };
    // Why Cursor cannot have taken the Run: it refused the stream, or the connection died before
    // Cursor answered and no GOAWAY said the stream might still be processed.
    const notTakenByCursor = () => {
        const goawayLastStreamId = _http2SessionGoawayLastStreamId.get(session);
        if (goawayLastStreamId !== undefined && (stream.id === undefined || goawayLastStreamId >= stream.id)) {
            return undefined;
        }
        if (refusedByCursor || stream.rstCode === http2.constants.NGHTTP2_REFUSED_STREAM)
            return "stream refused";
        if (goawayLastStreamId !== undefined)
            return `GOAWAY lastStreamID=${goawayLastStreamId}`;
        if (connectionLost)
            return "connection lost";
        return undefined;
    };
    const resendOnNewConnection = async (reason) => {
        const frames = unanswered ?? [];
        unanswered = undefined;
        resending = frames;
        streamGeneration++;
        if (inboundReaderStarted)
            stream.removeListener("data", onInboundChunk);
        trace(`h2 Run stream failed before Cursor answered on a session reused without ping (${reason}) — ` +
            `sending it again on a new connection (${frames.length} frame(s))`);
        // A refused stream leaves the connection serving other Runs; close() lets them drain.
        retireCachedSession(origin, session);
        rawStreamError = undefined;
        writable = true;
        remotelyClosed = false;
        connectionLost = false;
        refusedByCursor = false;
        streamCloseSeen = false;
        let next;
        try {
            session = await getSession(options.baseURL, resendSessionOptions);
            if (!locallyClosed && !terminalEvent && !streamFailure)
                next = openStream();
        }
        catch (error) {
            rawStreamError = error;
            writable = false;
        }
        resending = undefined;
        if (!next) {
            notifyResend(false);
            scheduleTerminalSettlement();
            return;
        }
        stream = next;
        attachStreamListeners(next);
        if (inboundReaderStarted) {
            next.on("data", onInboundChunk);
            armReadIdleWatchdog();
        }
        for (const frame of frames)
            backpressured = !next.write(frame);
        notifyResend(true);
    };
    const settleObservedTerminal = () => {
        terminalSettlementScheduled = false;
        if (terminalEvent || resending)
            return;
        if (locallyClosed) {
            finishInbound();
            stopInboundReader();
            settleTerminal({ kind: "local-close" });
            return;
        }
        if (unanswered) {
            // Bun can end a refused stream a turn before it reports the refusal; its `close` comes last.
            if (!streamCloseSeen && !streamFailure)
                return;
            const reason = streamFailure ? undefined : notTakenByCursor();
            if (reason) {
                void resendOnNewConnection(reason);
                return;
            }
            unanswered = undefined;
            notifyResend(false);
        }
        const failure = observedFailure();
        finishInbound(failure);
        stopInboundReader();
        settleTerminal(failure
            ? { kind: "remote-error", error: failure }
            : { kind: "remote-clean-close" });
    };
    const scheduleTerminalSettlement = () => {
        if (terminalEvent || terminalSettlementScheduled)
            return;
        terminalSettlementScheduled = true;
        // HTTP/2 often emits end/aborted immediately before error/close. One turn
        // lets the strongest terminal metadata win.
        setImmediate(settleObservedTerminal);
    };
    const onReadIdleTimeout = () => {
        readIdleTimer = undefined;
        if (locallyClosed || remotelyClosed || streamFailure)
            return;
        streamFailure = new CursorTransportError(`Cursor Run stream read-idle timeout after ${readIdleMs}ms — connection presumed dead`, { transient: true, replaySafe: true, code: "CURSOR_READ_IDLE_TIMEOUT" });
        writable = false;
        finishInbound(streamFailure);
        stopInboundReader();
        settleTerminal({ kind: "remote-error", error: streamFailure });
        try {
            stream.destroy(streamFailure);
        }
        catch { /* already closing */ }
    };
    const armReadIdleWatchdog = () => {
        clearReadIdleTimer();
        if (locallyClosed || remotelyClosed || streamFailure)
            return;
        readIdleTimer = setTimeout(onReadIdleTimeout, readIdleMs);
        readIdleTimer.unref?.();
    };
    const onInboundChunk = (chunk) => {
        armReadIdleWatchdog();
        noteSessionInbound(session);
        if (inboundEnded || inboundFailure)
            return;
        pendingChunks.push(new Uint8Array(chunk));
        const merged = mergeBuffers(pendingChunks);
        const parsed = Array.from(streamFrames(merged));
        const consumed = parsed.reduce((sum, frame) => sum + 5 + frame.payload.length, 0);
        pendingChunks.length = 0;
        if (consumed < merged.length)
            pendingChunks.push(merged.subarray(consumed));
        for (const frame of parsed) {
            frameArrivals.set(frame, ++lastArrival);
            if (compress && frame.flags & FLAG_END_STREAM)
                noteCompressionStatus(endStreamStatus(frame));
            enqueueFrame(frame);
        }
    };
    const startInboundReader = () => {
        if (inboundReaderStarted || locallyClosed || remotelyClosed || streamFailure)
            return;
        inboundReaderStarted = true;
        stream.on("data", onInboundChunk);
        armReadIdleWatchdog();
    };
    // Capture the HTTP/2 response status/headers and any stream-level error.
    // Without this, a non-200 or RST_STREAM surfaces as a silent clean end
    // (frames() just stops) — which looks exactly like "no response, no error".
    // A stream replaced by a resend reports nothing more, but still releases its session.
    function attachStreamListeners(target) {
        const generation = streamGeneration;
        const owner = session;
        const replaced = () => generation !== streamGeneration;
        let terminalSeen = false;
        const noteConnectionState = () => {
            if (target.rstCode === http2.constants.NGHTTP2_REFUSED_STREAM)
                refusedByCursor = true;
            if (terminalSeen)
                return;
            terminalSeen = true;
            connectionLost = owner.destroyed || _http2SessionTransportLost.has(owner);
        };
        target.on("response", (h) => {
            if (replaced())
                return;
            unanswered = undefined;
            noteSessionInbound(owner);
            responseHeaders = h;
            responseStatus = h[":status"] !== undefined ? Number(h[":status"]) : 0;
            trace(`h2 response: status=${responseStatus} headers=${JSON.stringify(stripPseudo(h))}`);
            noteCompressionHeaders(h);
        });
        target.on("trailers", (h) => {
            if (replaced())
                return;
            noteSessionInbound(owner);
            responseTrailers = h;
            trace(`h2 trailers: ${JSON.stringify(stripPseudo(h))}`);
            noteCompressionHeaders(h);
        });
        target.on("error", (err) => {
            if (replaced())
                return;
            noteConnectionState();
            writable = false;
            // Bun 1.3 also reports our own CANCEL reset as a stream error while the
            // response is still open; it is not a failure of a Run we closed.
            if (locallyClosed)
                return;
            rawStreamError = err;
            trace(`h2 stream error: ${err?.name}: ${err?.message}`);
            scheduleTerminalSettlement();
        });
        target.on("aborted", () => {
            if (replaced())
                return;
            noteConnectionState();
            writable = false;
            // Node and Bun also emit `aborted` for our own CANCEL reset while the
            // request side is still open; every local close sets the flag first.
            if (locallyClosed)
                return;
            rawStreamError ??= new CursorTransportError("Cursor Run stream aborted by remote", {
                transient: true,
                replaySafe: true,
                rstCode: target.rstCode,
                code: "ERR_HTTP2_STREAM_CANCEL",
            });
            scheduleTerminalSettlement();
        });
        target.on("end", () => {
            if (replaced())
                return;
            noteConnectionState();
            writable = false;
            scheduleTerminalSettlement();
        });
        target.on("close", () => {
            releaseHttp2Session(owner);
            if (replaced())
                return;
            noteConnectionState();
            streamCloseSeen = true;
            writable = false;
            remotelyClosed = !locallyClosed;
            if (remotelyClosed) {
                // Stop assigning sibling Runs to a connection that remotely lost one
                // of its streams. close() drains existing streams without destroying
                // them; the next Run opens a fresh HTTP/2 session.
                retireCachedSession(origin, owner);
            }
            trace(`h2 stream closed (status=${responseStatus}, local=${locallyClosed}, ` +
                `err=${rawStreamError instanceof Error ? rawStreamError.message : "none"})`);
            scheduleTerminalSettlement();
        });
    }
    attachStreamListeners(stream);
    // Reset with CANCEL, as Cursor CLI's transport does for an aborted call
    // (@connectrpc/connect-node 1.6.1). A plain close() leaves a stream whose
    // request write is still buffered open for good, which also keeps its
    // session held and the process alive.
    const closeLocally = () => {
        try {
            stream.close(http2.constants.NGHTTP2_CANCEL);
        }
        catch { /* already closing */ }
    };
    if (abortSignal) {
        abortHandler = () => {
            if (!locallyClosed) {
                locallyClosed = true;
                writable = false;
                inboundFrames.length = 0;
                pendingChunks.length = 0;
                finishInbound();
                stopInboundReader();
                settleTerminal({ kind: "local-close" });
                closeLocally();
            }
        };
        abortSignal.addEventListener("abort", abortHandler, { once: true });
        if (abortSignal.aborted)
            abortHandler();
    }
    startInboundReader();
    const streamUnusable = () => !writable || remotelyClosed || stream.closed || stream.destroyed;
    // Where a frame waits while the Run may still go out again on a new connection.
    const resendQueue = () => {
        if (locallyClosed || terminalEvent)
            return undefined;
        return resending ?? (streamUnusable() ? unanswered : undefined);
    };
    const assertWritable = () => {
        if (streamUnusable()) {
            if (locallyClosed) {
                throw new CursorLocalCancellationError("Cursor Run stream is closed locally");
            }
            throw observedFailure() ?? new CursorRunInterruptedError("Cursor Run stream is no longer writable");
        }
    };
    const writeFrame = (frame) => {
        const queue = resendQueue();
        if (queue) {
            // Goes out with the rest of the Run if it is sent again, and is dropped with it otherwise.
            queue.push(frame);
            return true;
        }
        try {
            const accepted = stream.write(frame);
            unanswered?.push(frame);
            backpressured = !accepted;
            return accepted;
        }
        catch (cause) {
            rawStreamError = cause;
            streamFailure = toTransportError(cause, "Cursor Run stream write failed");
            streamFailure.replaySafe = false;
            writable = false;
            scheduleTerminalSettlement();
            throw streamFailure;
        }
    };
    // Messages go out in write order: one written while another compresses waits behind it.
    let queuedWrites;
    return {
        write(msg) {
            if (!resendQueue())
                assertWritable();
            const gzip = compress && msg.length >= RUN_COMPRESS_MIN_BYTES;
            const ready = gzip ? compressedAhead.get(msg) : undefined;
            if ((!gzip || ready) && !queuedWrites)
                return writeFrame(ready ?? encodeFrame(0x00, msg));
            const queued = Promise.resolve(queuedWrites).catch(() => false).then(async () => {
                const frame = gzip ? await gzipRunFrame(msg) : encodeFrame(0x00, msg);
                if (locallyClosed)
                    throw new CursorLocalCancellationError("Cursor Run stream is closed locally");
                // Cursor ended the Run meanwhile. As for a message buffered just before that, the Run's own error reports it.
                if (!resendQueue() && streamUnusable())
                    return true;
                return writeFrame(frame);
            });
            queuedWrites = queued;
            const settled = () => {
                if (queuedWrites === queued)
                    queuedWrites = undefined;
            };
            queued.then(settled, settled);
            return queued;
        },
        compressionRejected: () => compressionRejected,
        waitForDrain() {
            if (!backpressured)
                return Promise.resolve();
            if (terminalEvent)
                return Promise.reject(drainTerminalError(terminalEvent));
            return new Promise((resolve, reject) => {
                let settled = false;
                let target = stream;
                let failLater;
                const detach = () => {
                    target.removeListener("drain", onDrain);
                    target.removeListener("error", onError);
                    target.removeListener("close", onClose);
                    resendListeners.delete(onResend);
                };
                const attach = () => {
                    target.once("drain", onDrain);
                    target.once("error", onError);
                    target.once("close", onClose);
                    if (unanswered || resending)
                        resendListeners.add(onResend);
                };
                const finish = (error) => {
                    if (settled)
                        return;
                    settled = true;
                    detach();
                    terminalListeners.delete(onTerminal);
                    if (error)
                        reject(error);
                    else
                        resolve();
                };
                const onDrain = () => {
                    backpressured = false;
                    finish();
                };
                const failOnError = (cause) => {
                    streamFailure ??= toTransportError(cause, "Cursor Run stream drain failed");
                    streamFailure.replaySafe = false;
                    finish(streamFailure);
                };
                const failOnClose = () => {
                    finish(locallyClosed
                        ? new CursorLocalCancellationError("Cursor Run stream closed locally during drain")
                        : observedFailure() ?? new CursorRunInterruptedError("Cursor Run stream closed before drain"));
                };
                // While the Run may still go out on a new connection, that decision settles the wait.
                const mayResend = () => !locallyClosed && (unanswered !== undefined || resending !== undefined);
                const onError = (cause) => {
                    if (!mayResend())
                        return failOnError(cause);
                    failLater ??= () => failOnError(cause);
                };
                const onClose = () => {
                    if (!mayResend())
                        return failOnClose();
                    failLater ??= failOnClose;
                };
                const onResend = (resent) => {
                    if (settled)
                        return;
                    if (!resent)
                        return (failLater ?? failOnClose)();
                    detach();
                    target = stream;
                    failLater = undefined;
                    if (!backpressured)
                        return finish();
                    attach();
                };
                // The Run's end settles it too: Node holds back `close` while a write
                // is buffered, and a response can end while the request is still
                // blocked, after which the read-idle watchdog no longer runs.
                const onTerminal = (event) => finish(drainTerminalError(event));
                attach();
                terminalListeners.add(onTerminal);
            });
        },
        end() {
            locallyClosed = true;
            writable = false;
            inboundFrames.length = 0;
            pendingChunks.length = 0;
            finishInbound();
            stopInboundReader();
            settleTerminal({ kind: "local-close" });
            // A blocked write cannot finish gracefully; discard it rather than leave
            // its stream and session referenced after the drain has been rejected.
            if (backpressured || queuedWrites)
                closeLocally();
            else
                stream.end();
        },
        async *frames() {
            try {
                while (true) {
                    const frame = await nextInboundFrame();
                    if (!frame)
                        break;
                    traceVerbose(`frame yield: flags=0x${frame.flags.toString(16)} payload=${frame.payload.length}B`);
                    yield frame;
                }
                remotelyClosed = !locallyClosed;
                if (locallyClosed)
                    return;
                // A clean HTTP/2 end before Cursor's turn_ended is still an interrupted
                // Run at the provider layer.
                throw observedFailure() ?? cursorRunTerminationError({
                    responseStatus,
                    responseHeaders,
                    responseTrailers,
                });
            }
            catch (error) {
                if (locallyClosed)
                    return;
                if (error instanceof CursorProviderError)
                    throw error;
                throw toTransportError(error, `Cursor Run transport interrupted: ${error instanceof Error ? error.message : "unknown error"}`);
            }
            finally {
                stopInboundReader();
            }
        },
        destroy() {
            if (!locallyClosed) {
                locallyClosed = true;
                writable = false;
                inboundFrames.length = 0;
                pendingChunks.length = 0;
                finishInbound();
                stopInboundReader();
                settleTerminal({ kind: "local-close" });
            }
            // end() may already have half-closed the request. destroy() must still
            // reset the stream if the peer has left its response open.
            closeLocally();
        },
        isClosed() {
            // A Run that may still go out on a new connection takes writes until that is decided.
            if (resendQueue())
                return false;
            // `end` (Cursor finished the response) stops writes before the stream's `close`.
            return streamUnusable() || locallyClosed;
        },
        onTerminal(listener) {
            if (terminalEvent) {
                try {
                    listener(terminalEvent);
                }
                catch { /* observers cannot destabilize teardown */ }
                return () => { };
            }
            terminalListeners.add(listener);
            return () => terminalListeners.delete(listener);
        },
    };
}
function mergeBuffers(buffers) {
    if (buffers.length === 0)
        return new Uint8Array(0);
    if (buffers.length === 1)
        return buffers[0];
    const total = buffers.reduce((s, b) => s + b.length, 0);
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const b of buffers) {
        merged.set(b, offset);
        offset += b.length;
    }
    return merged;
}
export function makeRequestId() {
    return crypto.randomUUID();
}
function stripPseudo(h) {
    const out = {};
    for (const [k, v] of Object.entries(h)) {
        if (k.startsWith(":")) {
            if (k === ":status")
                out[k] = v;
            continue;
        }
        if (k === "authorization" || k === "x-cursor-checksum") {
            out[k] = "<redacted>";
            continue;
        }
        out[k] = v;
    }
    return out;
}
