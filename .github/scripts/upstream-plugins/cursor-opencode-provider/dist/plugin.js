import { CURSOR_API_HOST, CURSOR_COMPACTION_LATEST_ANSWER_OPTION, CURSOR_COMPACTION_PENDING_OPTION, CURSOR_COMPACTION_TOOL_RESULTS_OPTION, CURSOR_COMPACTION_OPTION, CURSOR_DROPPED_VARIANT_OPTION, CURSOR_HOST_AGENT_OPTION, CURSOR_INTERRUPTED_CALLS_OPTION, CURSOR_LATEST_ANSWER_OPTION, CURSOR_PROVIDER_ID, CURSOR_SESSION_EDITS_DENIED_OPTION, CURSOR_SESSION_PERMISSIONS_UNAVAILABLE_OPTION, CURSOR_WEBSITE_HOST, } from "./shared.js";
import { cursorApiBaseURL, cursorGetServerConfigTelemetryEnabled } from "./plugin-core.js";
import { pollForTokens, exchangeApiKey, isExpiringSoon, generatePkceParams, generatePkceChallenge, buildLoginUrl, decodeJwtExpiryMs, isExchangeableApiKey } from "./auth.js";
import { renewSessionIfDue, resolveApiKeyToken, } from "./auth-renewal.js";
import { CursorAuthError } from "./errors.js";
import { errorMessage, trace } from "./debug.js";
import { classicInterruptedCalls, normalizeClassicInterruptedResults, replayClassicCursorRows } from "./classic-tool-results.js";
import { readCache, discoverModels, isCacheFresh, revalidateModelCache } from "./models.js";
import { modelsToConfig } from "./model-config.js";
import { loadClassicTools } from "./classic-tools.js";
import { opencodeGlobalCacheDir } from "./context/paths.js";
import { readStoredAuth } from "./context/auth-store.js";
import { resolveAgentUrl } from "./agent-url.js";
import { captureCursorShellResult, cursorShellEnvForCall, cursorShellOriginalCommand, cursorShellTimeoutMs, prepareCursorShellArgs, releaseCursorShellEnv, sanitizeRegisteredCursorShellOutput, setCursorShellPath, resolveCursorShellPath, } from "./shell-timeout.js";
import { applyHostPromptEvent, applyHostToolEvent, sessionActivity } from "./activity.js";
import { dispatchHostEventBridge } from "./host-event-bridge.js";
import { noteHostHistoryRewrite, settleHostHistoryRewrites } from "./host-history-rewrite.js";
import { createPromptHostAgentModeSwitch, setHostAgentModeSwitch } from "./host-agent-mode.js";
import { isHostPlanFileResolved, resolveHostPlanFile } from "./host-plan-file.js";
import { SYSTEM_REMINDER_OPEN } from "./protocol/host-tail-note.js";
import { loadSessionForPermissions, permissionsFromSession, sessionRulesDenyEdits } from "./protocol/session-edits.js";
import { forgetShellCompletions, restoreClassicShellWatches, setShellCompletionIdleDeliver } from "./shell-completion.js";
const MODULE_URL = new URL("./index.js", import.meta.url).href;
/**
 * The variant a user message names that its model no longer offers. OpenCode
 * 1.x then sends the model's options without any variant (upstream
 * `session/llm/request.ts`, `input.model.variants[input.user.model.variant]`),
 * which would run the default variant in its place. The title agent's small
 * call never applies the variant, so it is not dropped there.
 */
function droppedVariant(input) {
    if (input.agent === "title")
        return undefined;
    const model = input.model;
    const named = input.message?.model;
    const variant = named?.variant;
    if (typeof variant !== "string" || variant === "" || variant === "default")
        return undefined;
    if (named?.providerID !== model.providerID || named?.modelID !== model.id)
        return undefined;
    const variants = model.variants;
    return variants && typeof variants === "object" && Object.hasOwn(variants, variant) ? undefined : variant;
}
/**
 * The tool results of one OpenCode 1.x assistant message, as the request path
 * gives them to Cursor: stored parts go through `normalizeClassicInterruptedResults`
 * first (an interrupted call stays a failure with its progress text, a shell
 * timeout or non-zero exit keeps its notice), then 1.19.6 `message-v2.ts`'s
 * projection. Pending and running calls have none.
 */
function stepToolResults(message) {
    const parts = normalizeClassicInterruptedResults([message])[0]?.parts;
    if (!Array.isArray(parts))
        return [];
    return parts.flatMap((raw) => {
        const part = raw;
        if (part?.type !== "tool" || typeof part.callID !== "string" || typeof part.tool !== "string")
            return [];
        const state = part.state;
        const call = { toolCallId: part.callID, toolName: part.tool };
        if (state?.status === "completed" && typeof state.output === "string") {
            const compacted = !!state.time?.compacted;
            return [{ ...call, output: { type: "text", value: compacted ? "[Old tool result content cleared]" : state.output } }];
        }
        if (state?.status === "error" && typeof state.error === "string") {
            return [{ ...call, output: { type: "error-text", value: state.error } }];
        }
        return [];
    });
}
/** Whether 1.19.6 `message-v2.ts` gives this assistant message to the model: not an empty one, nor a failed one unless aborted. */
function isModelAnswer({ info, parts }) {
    return Array.isArray(parts) && parts.some((part) => part?.type !== "step-start" && part?.type !== "reasoning")
        && (!info?.error || info.error.name === "MessageAbortedError");
}
/** The user messages after the latest answer or finished summary, with the text 1.19.6 gives the model. */
function pendingUserMessages(messages) {
    const pending = [];
    const attempted = new Set();
    for (const message of [...messages].reverse()) {
        const info = message?.info;
        if (info?.role === "assistant") {
            if (info.summary === true || info.mode === "compaction") {
                if (info.finish && !info.error)
                    break;
                continue;
            }
            if (isModelAnswer(message))
                break;
            attempted.add(info.parentID);
        }
        else if (info?.role === "user" && Array.isArray(message.parts)) {
            const texts = message.parts.filter((part) => part?.type === "text" && !part.ignored && typeof part.text === "string" && part.text);
            // 1.19.6 `session/reminders.ts` stores its reminder on the latest user message. On one with
            // no other text (an image) that is no request. Its build switch can go on after the closing tag.
            if (texts.every((part) => part.synthetic && part.text.startsWith(SYSTEM_REMINDER_OPEN)))
                continue;
            const parts = texts.map((part) => part.text);
            const asked = attempted.has(info.id);
            pending.unshift({
                text: parts.join("\n"), attempted: asked,
                ...(asked && parts.length > 1 ? { parts } : {}),
            });
        }
    }
    return pending;
}
/**
 * Raw `crsr_` or `grok_` key behind an API-key login: under `metadata.apiKey` (saved at
 * login, and merged there from the prompt inputs by OpenCode's CLI), or as
 * `key` itself when OpenCode stored the typed key without our exchange.
 */
function storedApiKey(auth) {
    const fromMetadata = auth.metadata?.apiKey;
    if (typeof fromMetadata === "string" && isExchangeableApiKey(fromMetadata))
        return fromMetadata;
    return isExchangeableApiKey(auth.key) ? auth.key : undefined;
}
function sessionTokens(auth) {
    // Cursor's IDE refreshes with the stored refresh token and then stores the
    // new access token as both; an empty refresh field means the same.
    return { accessToken: auth.access, refreshToken: auth.refresh || auth.access };
}
/** Whether `latest` is still the credential a renewal started from. */
function isSameCredential(latest, started) {
    if (latest.type === "oauth" && started.type === "oauth") {
        return latest.access === started.access && latest.refresh === started.refresh;
    }
    if (latest.type === "api" && started.type === "api") {
        return latest.key === started.key && storedApiKey(latest) === storedApiKey(started);
    }
    return false;
}
/** Names of the host's own user-selectable primary agents, from `app.agents()`. */
function primaryAgentNames(response) {
    const list = Array.isArray(response)
        ? response
        : Array.isArray(response?.data)
            ? response.data
            : undefined;
    if (!list)
        return undefined;
    const names = new Set();
    for (const item of list) {
        if (typeof item?.name !== "string" || item.mode === "subagent" || item.hidden === true)
            continue;
        names.add(item.name);
    }
    return names;
}
/**
 * Install the OpenCode 1.x host-agent switch. Returns the agent-list refresh,
 * which the caller runs once the host serves requests: the list is read from
 * the host's own API, and a failed read leaves SwitchMode provider-owned.
 */
function installPromptHostAgentModeSwitch(input, sessionClient, promptAsync) {
    const app = input.client?.app;
    const agents = app?.agents;
    // Nothing to install; a switch another entrypoint installed stays in place.
    if (typeof promptAsync !== "function" || typeof agents !== "function")
        return undefined;
    let primary;
    const refresh = () => agents.call(app)
        .then((response) => { primary = primaryAgentNames(response) ?? primary; })
        .catch((error) => trace(`host-agent-mode: agent list unavailable: ${errorMessage(error)}`));
    const { apply, accepts } = createPromptHostAgentModeSwitch(async ({ sessionID, agent, text }) => {
        await promptAsync.call(sessionClient, {
            path: { id: sessionID },
            body: { agent, parts: [{ type: "text", text, synthetic: true }] },
        });
        void refresh();
    }, () => primary);
    setHostAgentModeSwitch(apply, { resumesTurn: true, accepts });
    return refresh;
}
export async function CursorPlugin(input) {
    const cacheDir = opencodeGlobalCacheDir();
    const apiBaseURL = cursorApiBaseURL();
    const classicTools = await loadClassicTools();
    const sessionClient = input.client?.session;
    const promptAsync = sessionClient?.promptAsync;
    // Cursor SwitchMode without an advertised plan_enter selects the host's
    // primary agent the OpenCode 1.x way once its Run has ended. The OpenCode 2.0
    // entrypoint replaces this with `session.switchAgent` in its own setup().
    const refreshHostAgents = installPromptHostAgentModeSwitch(input, sessionClient, promptAsync);
    // Capability-gated idle delivery for Cursor-managed background-shell completions (#150).
    let disposeShellCompletions;
    if (typeof promptAsync === "function") {
        disposeShellCompletions = setShellCompletionIdleDeliver(async (sessionID, notes) => {
            await promptAsync.call(sessionClient, {
                path: { id: sessionID },
                body: { parts: notes.map((text) => ({ type: "text", text, synthetic: true })) },
                throwOnError: true,
            });
        });
        void restoreClassicShellWatches(cacheDir);
    }
    let hostAgentsLoaded;
    const sessionGet = sessionClient?.get;
    const getSession = typeof sessionGet === "function"
        ? (sessionID) => sessionGet.call(sessionClient, { path: { id: sessionID } })
        : undefined;
    const sessionMessages = sessionClient?.messages;
    /**
     * What a compaction needs from the session (OpenCode 1.x `session.messages`):
     * which provider gave the latest real answer (assistant `providerID`,
     * only completed compaction summaries count; `unknown` when messages cannot be read,
     * so the provider imports the transcript rather than summarize a checkpoint
     * that may miss turns), and the tool results of the latest Cursor step, which
     * end the held turn before the summary. 1.19.6 `message-v2.ts` gives those to
     * the model as `output-available` (completed, or an interrupted error with
     * output) or `output-error`; the compaction prompt carries none of them.
     * `pending`: the user messages no answer follows yet.
     */
    const compactionFacts = async (sessionID) => {
        const unknown = { latestAnswer: "unknown", toolResults: [], pending: [] };
        if (typeof sessionMessages !== "function")
            return unknown;
        try {
            const response = await sessionMessages.call(sessionClient, { path: { id: sessionID } });
            const list = Array.isArray(response) ? response
                : Array.isArray(response?.data) ? response.data
                    : undefined;
            if (!list)
                return unknown;
            const pending = pendingUserMessages(list);
            let sawCursor = false;
            for (let index = list.length - 1; index >= 0; index--) {
                const entry = list[index];
                const info = entry?.info;
                if (info?.role !== "assistant")
                    continue;
                if (info.summary === true || info.mode === "compaction") {
                    // OpenCode creates the summary message before it calls this hook.
                    if (!info.finish || info.error)
                        continue;
                    return { latestAnswer: info.providerID === CURSOR_PROVIDER_ID ? "cursor" : "other", toolResults: [], pending };
                }
                if (info.providerID !== CURSOR_PROVIDER_ID)
                    return { latestAnswer: "other", toolResults: [], pending };
                const toolResults = stepToolResults(entry);
                // A Cursor turn that failed without running tools may have left the checkpoint where it was.
                // Its older step's results already reached Cursor; replaying them would invent a call.
                if (info.error && toolResults.length === 0) {
                    sawCursor = true;
                    continue;
                }
                return { latestAnswer: "cursor", toolResults: sawCursor ? [] : toolResults, pending };
            }
            return { latestAnswer: "cursor", toolResults: [], pending };
        }
        catch {
            return unknown;
        }
    };
    /** Who wrote the last answer of each session's current prompt; its `chat.params` follows. */
    const promptAnswers = new Map();
    /** The Cursor calls OpenCode stopped in each session's current prompt, read before the prompt hides it. */
    const promptInterruptedCalls = new Map();
    const recordPromptAnswer = (messages) => {
        const entries = messages;
        const sessionID = entries.at(-1)?.info?.sessionID;
        if (typeof sessionID !== "string")
            return;
        promptAnswers.delete(sessionID);
        promptInterruptedCalls.delete(sessionID);
        const interrupted = classicInterruptedCalls(messages);
        if (interrupted.length > 0)
            promptInterruptedCalls.set(sessionID, interrupted);
        for (const entry of [...entries].reverse()) {
            if (entry.info?.role !== "assistant" || !isModelAnswer(entry))
                continue;
            promptAnswers.set(sessionID, entry.info.providerID === CURSOR_PROVIDER_ID ? "cursor" : "other");
            return;
        }
    };
    /** Who wrote each session's finished compaction summary, until `session.compacted` commits it. */
    const summaryProviders = new Map();
    const recordSummaryProvider = (info) => {
        const message = info;
        if (message.role !== "assistant" || message.summary !== true || typeof message.sessionID !== "string")
            return;
        if (message.finish && !message.error && typeof message.providerID === "string") {
            summaryProviders.set(message.sessionID, message.providerID);
        }
        else
            summaryProviders.delete(message.sessionID);
    };
    /**
     * Another model's summary replaced the history Cursor's conversation holds.
     * The tail OpenCode 1.x keeps can still end on Cursor's own answer, so the
     * next prompt cannot show it. The host publishes both events before the
     * prompt that follows the summary.
     */
    const recordCompaction = (sessionID, eventID) => {
        const provider = summaryProviders.get(sessionID);
        summaryProviders.delete(sessionID);
        if (!provider || provider === CURSOR_PROVIDER_ID || typeof eventID !== "string")
            return;
        void noteHostHistoryRewrite(opencodeGlobalCacheDir(), sessionID, eventID).catch((error) => {
            trace(`host compaction: persistence failed: ${errorMessage(error)}`);
        });
    };
    let lastPersistAttempt;
    async function persistAuth(body) {
        await input.client.auth.set({
            path: { id: CURSOR_PROVIDER_ID },
            body,
        });
    }
    /** Persist refreshed credentials without failing the caller that already holds a live token. */
    async function persistAuthBestEffort(body) {
        try {
            await persistAuth(body);
        }
        catch {
            // ignore — token is still usable for this process
        }
    }
    /**
     * Durable credentials OpenCode stores on disk (same file getAuth() reads in
     * the normal path). Used from `config`, which has no getAuth() callback.
     */
    async function authFromStore() {
        return readStoredAuth(CURSOR_PROVIDER_ID);
    }
    /**
     * Prefer OpenCode's live getAuth(); fall back to the durable store so loader
     * and config share the same underlying credentials when possible.
     */
    async function authForLoader(getAuth) {
        // getAuth is also called long after the loader returned (per-Run token
        // resolution); never let a host-side failure there hide the durable store.
        return (await getAuth().catch(() => undefined)) ?? (await authFromStore());
    }
    /**
     * Persist a renewed credential unless the stored one changed meanwhile (a
     * re-login, or another process's renewal): never overwrite newer state.
     */
    async function persistRenewal(started, next, readCurrent) {
        // One attempt per renewed token: when the write fails (read-only store,
        // injected OPENCODE_AUTH_CONTENT) later Runs keep the in-memory token
        // instead of re-reading and re-writing the store on every turn.
        const token = next.type === "oauth" ? next.access : next.type === "api" ? next.key : undefined;
        if (token === undefined || token === lastPersistAttempt)
            return;
        lastPersistAttempt = token;
        const latest = await readCurrent().catch(() => undefined);
        if (!latest || !isSameCredential(latest, started)) {
            trace("auth: stored Cursor credential changed during renewal; keeping the stored one");
            return;
        }
        await persistAuthBestEffort(next);
    }
    /** Browser-login session: renew when due (or forced) and persist the result. */
    async function resolveSession(auth, readCurrent, force = false) {
        const renewal = await renewSessionIfDue(sessionTokens(auth), { baseUrl: apiBaseURL, force });
        if (renewal.renewed) {
            // Preserve optional OAuth fields (v2 Auth / plugin may carry these).
            const extras = auth;
            await persistRenewal(auth, {
                type: "oauth",
                access: renewal.accessToken,
                refresh: renewal.accessToken,
                expires: decodeJwtExpiryMs(renewal.accessToken) ?? Date.now(),
                ...(extras.accountId !== undefined ? { accountId: extras.accountId } : {}),
                ...(extras.enterpriseUrl !== undefined ? { enterpriseUrl: extras.enterpriseUrl } : {}),
            }, readCurrent);
        }
        return renewal;
    }
    /** API-key login: re-exchange the stored raw key when the JWT nears expiry. */
    async function resolveApiKeyLogin(auth, readCurrent, force = false) {
        const apiKey = storedApiKey(auth);
        if (!apiKey) {
            // Saved by an older version that kept only the exchanged JWT and its
            // refresh token. Cursor renews API-key logins only by exchanging the key.
            if (!isExpiringSoon(auth.key, 30))
                return auth.key;
            throw new CursorAuthError("This Cursor API-key login was saved without the key, so it cannot be renewed; sign in again with the API key", { code: "api_key_missing" });
        }
        const token = await resolveApiKeyToken(apiKey, {
            baseUrl: apiBaseURL,
            ...(isExchangeableApiKey(auth.key) ? {} : { seed: auth.key }),
            force,
        });
        if (token.renewed) {
            const { refreshToken: _unused, ...metadata } = auth.metadata ?? {};
            await persistRenewal(auth, {
                type: "api",
                key: token.accessToken,
                metadata: { ...metadata, apiKey },
            }, readCurrent);
        }
        return token.accessToken;
    }
    /**
     * Current access token for the stored credential. The two credential kinds
     * are handled by separate paths and never substitute for each other.
     */
    async function resolveAccessToken(auth, readCurrent, force = false) {
        if (auth.type === "oauth")
            return (await resolveSession(auth, readCurrent, force)).accessToken;
        if (auth.type === "api")
            return resolveApiKeyLogin(auth, readCurrent, force);
        return undefined;
    }
    /** Best-effort token for startup work (model discovery, endpoint warmup). */
    async function startupAccessToken(auth, readCurrent) {
        try {
            return await resolveAccessToken(auth, readCurrent);
        }
        catch (error) {
            // Surfaced again, with the same message, when a Run asks for a token.
            trace(`auth: no usable Cursor token at startup (${errorMessage(error)})`);
            return undefined;
        }
    }
    async function loadModels() {
        const cached = await readCache(cacheDir);
        // Config runs before auth.loader and has no getAuth(); read the durable
        // store (normally the same source getAuth() uses). The host publishes this
        // returned list, so a still-fresh cache is rechecked here too. A failed
        // check keeps the cached models.
        const auth = await authFromStore();
        if (auth) {
            const accessToken = await startupAccessToken(auth, authFromStore);
            if (accessToken) {
                try {
                    const snapshot = await revalidateModelCache(accessToken, cacheDir, { baseURL: apiBaseURL });
                    return modelsToConfig(snapshot.models);
                }
                catch {
                    // Keep the last good cache; an empty failure leaves the list empty.
                }
            }
        }
        // Preserve stale-on-failure/offline behavior for an existing cache.
        return cached?.models.length ? modelsToConfig(cached.models) : {};
    }
    return {
        tool: {
            // `websearch` is a reserved OpenCode id and is filtered for third-party
            // providers after plugin tools are merged. Use the collision-safe id
            // Cursor already sees so this host-side fallback survives that filter.
            custom_websearch: classicTools.webSearch,
            // Commits Cursor-generated image bytes, which cannot travel through the
            // host's text `write`. Handle-only, so its presence in the catalog does
            // not give any model a way to write arbitrary files — see image-save.ts.
            cursor_image_save: classicTools.imageSave,
        },
        async dispose() {
            disposeShellCompletions?.();
            await settleHostHistoryRewrites();
        },
        async event({ event }) {
            // The SDK's event union predates these prompt events; read them untyped.
            applyHostPromptEvent(sessionActivity, event.type, event.properties);
            applyHostToolEvent(sessionActivity, event.type, event.properties);
            switch (event.type) {
                case "session.created":
                    sessionActivity.linkSession(event.properties.info.id, event.properties.info.parentID);
                    sessionActivity.recordActivity(event.properties.info.id);
                    break;
                case "session.updated":
                    sessionActivity.linkSession(event.properties.info.id, event.properties.info.parentID);
                    break;
                case "session.deleted":
                    forgetShellCompletions(event.properties.info.id);
                    summaryProviders.delete(event.properties.info.id);
                    promptAnswers.delete(event.properties.info.id);
                    promptInterruptedCalls.delete(event.properties.info.id);
                    sessionActivity.removeSession(event.properties.info.id);
                    break;
                case "session.compacted":
                    recordCompaction(event.properties.sessionID, event.id);
                    break;
                case "message.updated":
                    recordSummaryProvider(event.properties.info);
                    sessionActivity.recordActivity(event.properties.info.sessionID);
                    break;
                case "message.part.updated":
                    sessionActivity.recordActivity(event.properties.part.sessionID);
                    // Rejection/abort can stop the classic host before a continuation or
                    // execute.after. Its persisted tool state is still authoritative.
                    if (event.properties.part.type === "tool" && event.properties.part.state.status === "error") {
                        releaseCursorShellEnv(event.properties.part.callID);
                    }
                    break;
            }
            await dispatchHostEventBridge({
                event,
                client: input.client,
                directory: input.directory,
                serverUrl: input.serverUrl,
            });
        },
        async "experimental.chat.messages.transform"(_hookInput, output) {
            recordPromptAnswer(output.messages);
            // The classic host retains the original array and discards hook output.
            // Replace entries with request-only clones, preserving array identity.
            const normalized = replayClassicCursorRows(normalizeClassicInterruptedResults(output.messages));
            for (let index = 0; index < output.messages.length; index++)
                output.messages[index] = normalized[index];
        },
        async "tool.execute.before"(hookInput, output) {
            if (hookInput.tool !== "bash")
                return;
            // bash/zsh retain the original display/permission command and wrap via
            // shell.env. sh/dash disclose the managed launcher inline because their
            // non-interactive `-c` path ignores BASH_ENV / ZDOTDIR.
            prepareCursorShellArgs(hookInput.callID, output.args, {
                shellPath: resolveCursorShellPath(undefined, input.directory),
            });
        },
        async "shell.env"(hookInput, output) {
            const env = cursorShellEnvForCall(hookInput.callID);
            if (!env)
                return;
            Object.assign(output.env, env);
        },
        async "tool.execute.after"(hookInput, output) {
            if (hookInput.tool !== "bash")
                return;
            try {
                output.title = cursorShellOriginalCommand(hookInput.callID) ?? output.title;
                output.output = captureCursorShellResult(hookInput.callID, output.output, output.metadata);
                // OpenCode's bash GUI falls back to metadata.output when output is empty
                // (`props.output || props.metadata.output`), so strip private markers there too.
                if (output.metadata && typeof output.metadata === "object") {
                    const metadata = output.metadata;
                    if (typeof metadata.output === "string") {
                        metadata.output = sanitizeRegisteredCursorShellOutput(hookInput.callID, metadata.output);
                    }
                    // The stored output keeps only a display notice, and the saved
                    // outcome does not survive consumption or a restart.
                    const timeoutMs = cursorShellTimeoutMs(hookInput.callID);
                    if (timeoutMs !== undefined)
                        metadata.cursorShellTimeoutMs = timeoutMs;
                }
            }
            finally {
                releaseCursorShellEnv(hookInput.callID);
            }
        },
        async "chat.params"(hookInput, output) {
            if (hookInput.model.providerID !== CURSOR_PROVIDER_ID)
                return;
            // Agent changes can replace the host system prompt and mode contract.
            // Carry the canonical OpenCode id so an incompatible Cursor checkpoint
            // is rotated instead of resuming the prior agent's prompt.
            output.options[CURSOR_HOST_AGENT_OPTION] = hookInput.agent;
            const latestAnswer = promptAnswers.get(hookInput.sessionID);
            if (latestAnswer === undefined || hookInput.agent === "compaction")
                delete output.options[CURSOR_LATEST_ANSWER_OPTION];
            else
                output.options[CURSOR_LATEST_ANSWER_OPTION] = latestAnswer;
            const interrupted = promptInterruptedCalls.get(hookInput.sessionID);
            if (interrupted === undefined || hookInput.agent === "compaction")
                delete output.options[CURSOR_INTERRUPTED_CALLS_OPTION];
            else
                output.options[CURSOR_INTERRUPTED_CALLS_OPTION] = interrupted;
            const dropped = droppedVariant(hookInput);
            if (dropped === undefined)
                delete output.options[CURSOR_DROPPED_VARIANT_OPTION];
            else
                output.options[CURSOR_DROPPED_VARIANT_OPTION] = dropped;
            delete output.options[CURSOR_SESSION_EDITS_DENIED_OPTION];
            delete output.options[CURSOR_SESSION_PERMISSIONS_UNAVAILABLE_OPTION];
            // First Cursor request: the host now serves its API, so read its agents
            // before any Run can raise SwitchMode. Concurrent first requests share
            // the one read; later requests find it settled.
            hostAgentsLoaded ??= refreshHostAgents?.();
            await hostAgentsLoaded;
            // The session payload is read once per request. Its permissions, when
            // present, say whether a session edit deny outlasts an agent switch.
            // The plan file is fixed per session, so it is resolved only once.
            if (hookInput.agent !== "compaction" && getSession) {
                const loaded = await loadSessionForPermissions(() => getSession(hookInput.sessionID)).catch(() => undefined);
                if (!loaded) {
                    output.options[CURSOR_SESSION_PERMISSIONS_UNAVAILABLE_OPTION] = true;
                    return;
                }
                output.options[CURSOR_SESSION_EDITS_DENIED_OPTION] = sessionRulesDenyEdits(permissionsFromSession(loaded));
                if (!isHostPlanFileResolved(hookInput.sessionID)) {
                    await resolveHostPlanFile({
                        sessionID: hookInput.sessionID,
                        getSession,
                        session: loaded,
                        worktree: input.worktree || input.project?.worktree,
                        vcs: !!input.project?.vcs,
                    });
                }
            }
            // OpenCode's compaction pipeline invokes the LLM with agent="compaction".
            // Carry that stable runtime fact into LanguageModelV3 providerOptions so
            // the provider never has to guess from an empty tool list.
            if (hookInput.agent === "compaction") {
                output.options[CURSOR_COMPACTION_OPTION] = true;
                const facts = await compactionFacts(hookInput.sessionID);
                output.options[CURSOR_COMPACTION_LATEST_ANSWER_OPTION] = facts.latestAnswer;
                if (facts.pending.length > 0)
                    output.options[CURSOR_COMPACTION_PENDING_OPTION] = facts.pending;
                if (facts.toolResults.length > 0)
                    output.options[CURSOR_COMPACTION_TOOL_RESULTS_OPTION] = facts.toolResults;
            }
        },
        async config(cfg) {
            setCursorShellPath(cfg.shell, input.directory);
            cfg.provider ??= {};
            const models = await loadModels();
            const existing = cfg.provider[CURSOR_PROVIDER_ID];
            if (existing) {
                // Provider already declared (e.g. README stub with models: {}) —
                // still inject the cached model list when the user hasn't filled it in.
                const existingModels = existing.models;
                if (!existingModels || Object.keys(existingModels).length === 0) {
                    ;
                    existing.models = models;
                }
                return;
            }
            cfg.provider[CURSOR_PROVIDER_ID] = {
                name: "Cursor Integration",
                npm: MODULE_URL,
                models,
            };
        },
        auth: {
            provider: CURSOR_PROVIDER_ID,
            methods: [
                {
                    type: "oauth",
                    label: "Cursor account (browser login)",
                    async authorize() {
                        const params = generatePkceParams();
                        const challenge = await generatePkceChallenge(params.verifier);
                        const websiteUrl = process.env.CURSOR_WEBSITE_URL ?? `https://${CURSOR_WEBSITE_HOST}`;
                        const apiBaseUrl = process.env.CURSOR_API_BASE_URL ?? `https://${CURSOR_API_HOST}`;
                        const url = buildLoginUrl(challenge, params.uuid, websiteUrl);
                        return {
                            url,
                            instructions: "Open this URL in a browser to sign in to Cursor",
                            method: "auto",
                            async callback() {
                                const result = await pollForTokens(params.uuid, params.verifier, apiBaseUrl);
                                return {
                                    type: "success",
                                    provider: CURSOR_PROVIDER_ID,
                                    access: result.accessToken,
                                    refresh: result.refreshToken,
                                    expires: decodeJwtExpiryMs(result.accessToken) ?? Date.now(),
                                };
                            },
                        };
                    },
                },
                {
                    type: "api",
                    label: "API key (cursor.com/settings)",
                    prompts: [
                        {
                            type: "text",
                            key: "apiKey",
                            message: "Cursor API key",
                            placeholder: "crsr_... or grok_...",
                            validate(value) {
                                if (!isExchangeableApiKey(value))
                                    return "API key should start with crsr_ or grok_";
                                return undefined;
                            },
                        },
                    ],
                    async authorize(inputs) {
                        const apiKey = inputs?.apiKey;
                        if (!apiKey)
                            return { type: "failed" };
                        try {
                            const result = await exchangeApiKey(apiKey, apiBaseURL);
                            return {
                                type: "success",
                                key: result.accessToken,
                                provider: CURSOR_PROVIDER_ID,
                                // Keep the raw key: Cursor renews an API-key login only by
                                // exchanging the key again (its refresh token is never used).
                                metadata: { apiKey },
                            };
                        }
                        catch {
                            return { type: "failed" };
                        }
                    },
                },
            ],
            async loader(getAuth) {
                const readCurrent = () => authForLoader(getAuth);
                const auth = await readCurrent();
                // Model discovery and endpoint warmup need a token: like any request,
                // that renews a due session (or expiring API-key JWT) first.
                const accessToken = auth ? await startupAccessToken(auth, readCurrent) : undefined;
                if (accessToken) {
                    // Skip when config already wrote a fresh cache (avoids a second
                    // AvailableModels round-trip on startup). Config rechecks a fresh
                    // cache itself, so this only covers a cache config could not refresh.
                    const cached = await readCache(cacheDir);
                    if (!cached || cached.models.length === 0 || !isCacheFresh(cached)) {
                        // Await so an empty/missing cache is written before the loader returns
                        // (fire-and-forget often loses the race on short-lived CLI commands).
                        await discoverModels(accessToken, cacheDir, { baseURL: apiBaseURL }).catch(() => { });
                    }
                    // Resolve the region-specific Run stream origin so the first turn
                    // does not spend time on GetServerConfig. Best-effort: a failure is
                    // surfaced by startSession, which can fail the actual model call with
                    // a clear endpoint-resolution error instead of using global fallback.
                    await resolveAgentUrl(accessToken, {
                        apiBaseURL,
                        telemetryEnabled: cursorGetServerConfigTelemetryEnabled(),
                    }).catch(() => { });
                }
                // Asked for on every Run open: reads the live credential (so a
                // re-login applies without a restart), renews it when due, persists the
                // renewal. This is how OpenCode's own OAuth providers hand over
                // credentials (codex, xai, copilot: a `fetch` that calls getAuth() per
                // request): no token is placed in the options, which OpenCode serves
                // unredacted from /provider; a function is dropped there.
                const getAccessToken = async (request) => {
                    const current = await readCurrent();
                    const token = current
                        ? await resolveAccessToken(current, readCurrent, request?.forceRefresh === true)
                        : undefined;
                    if (!token)
                        throw new CursorAuthError("No Cursor login found; sign in to Cursor", { code: "no_credential" });
                    return token;
                };
                return {
                    getAccessToken,
                    workspaceRoot: input.directory,
                    cacheDir,
                };
            },
        },
    };
}
