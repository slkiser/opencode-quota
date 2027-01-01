import { attachmentLimits } from "./attachment-limits.js";
import { nativeAccess, parseNativeMedia } from "./native-media.js";
import { admitAttachments, includeAttachments } from "./opencode2/attachment-input.js";
import { selectTurnVideos } from "./opencode2/native-video.js";
import { CURSOR_PROVIDER_ID, CURSOR_COMPACTION_CODE_OPTION, CURSOR_COMPACTION_FAILURE_OPTION, CURSOR_COMPACTION_HOOK_OPTION, CURSOR_COMPACTION_OPTION, CURSOR_HOST_AGENT_OPTION, CURSOR_SESSION_EDITS_DENIED_OPTION, CURSOR_SESSION_GENERATE_OPTION, CURSOR_SESSION_PERMISSIONS_UNAVAILABLE_OPTION, } from "./shared.js";
import { createSdk, cursorApiBaseURL, cursorGetServerConfigTelemetryEnabled, isCursorPackage } from "./plugin-core.js";
import { opencode2PlanDir, opencodeGlobalCacheDir, setNativePlansDir } from "./context/paths.js";
import { discoverModelCache, isCacheFresh, readCache, revalidateModelCache, } from "./models.js";
import { resolveAgentUrl } from "./agent-url.js";
import { applyHostPromptEvent, applyHostToolEvent, sessionActivity } from "./activity.js";
import { notifyHostInterrupt } from "./host-interrupt.js";
import { announceHostSteer, forgetEarlySteerOfInbox, forgetEarlySteers, rememberQueuedSteer, takeQueuedSteer, } from "./host-steer.js";
import { fetchOpenCodeWebSearchText, parseExaWebSearchResults, } from "./web-tools.js";
import { armCursorShellCreate, captureCursorShellResult, captureCursorShellFailure, mergeShellCaptureMetadata, prepareCursorShellCreate, prepareCursorShellArgs, releaseCursorShellEnv, sanitizeRegisteredCursorShellOutput, } from "./shell-timeout.js";
import { applyCursorProviderInventory, CURSOR_INTEGRATION_ID, shortVariantAliases } from "./opencode2/catalog.js";
import { applyCursorIntegration, requireCursorAccessToken, } from "./opencode2/integration.js";
import { registerTodoTools } from "./opencode2/todo-tools.js";
import { registerCursorImageSaveTool } from "./opencode2/image-save-tool.js";
import { registerCursorUsage } from "./opencode2/usage.js";
import { OPENCODE_2_TOOL_DIALECT } from "./protocol/tools.js";
import { clearSessionTodos } from "./todo-store.js";
import { markCompactionSession } from "./compaction-marker.js";
import { compactionCode, compactionFailure } from "./compaction-run.js";
import { compactionModelSettings, hookPrompt, isBackgroundCompaction, modelRequestSettings, summarizeThroughModel } from "./opencode2/compaction-hook.js";
import { awaitHostHistoryRewrite, noteHostHistoryRewrite, settleHostHistoryRewrites } from "./host-history-rewrite.js";
import { getSessionDirectory, markSessionDirectory } from "./session-directory.js";
import { rememberHostSkillFiles } from "./context/skills.js";
import { errorMessage, trace } from "./debug.js";
import { withAbortDeadline } from "./deadline.js";
import { CursorAuthError, CursorTransportError } from "./errors.js";
import { processShared } from "./process-shared.js";
import { loadSessionForPermissions, sessionRulesDenyEdits } from "./protocol/session-edits.js";
import { cancelHostAgentModeSwitch, hostAgentSwitchPromptText, setHostAgentModeSwitch, } from "./host-agent-mode.js";
import { forgetShellCompletions } from "./shell-completion.js";
import { recordNativeShellExit } from "./shell-native.js";
import { clearActiveCursorMode, } from "./protocol/switch-mode.js";
import { isHostPlanAgent } from "./protocol/cursor-mode.js";
import { CursorPlugin } from "./plugin.js";
import { nativeToolRefusal, preserveNativeToolResults } from "./opencode2/tool-results.js";
/**
 * OpenCode 2.0 plugin.
 *
 * Separate from `plugin-v2.ts` on purpose: the OpenCode 1.18 `/v2/promise` API
 * and the 2.0 API are source-incompatible (hook signatures, OAuth value type,
 * provider schema), so they cannot share an entrypoint. Shared behavior lives in
 * `plugin-core.ts`, `model-config.ts`, and `opencode2/*`.
 *
 * Models register in memory via `ctx.provider.transform` + `editor.add` +
 * `reload()`. Nothing is written into `opencode.json`.
 *
 * Dual export: `{ id, setup, server: CursorPlugin }`. OpenCode 2.0 Host.resolve
 * loads `./server` then `setup()`. OpenCode 1.18 also prefers `exports["./server"]`
 * and then calls `server()` so classic 1.x hooks still run.
 *
 * Load with:  { "plugins": ["cursor-opencode-provider@latest"] }  (no subpath)
 * or a local package directory under `$OPENCODE_CONFIG_DIR/plugins/` that
 * re-exports `dist/plugin-opencode2.js` (OpenCode 2.0 requires a directory,
 * not a .js path).
 */
async function loadModels(cacheDir, accessToken, forceRefresh = false) {
    const options = { baseURL: cursorApiBaseURL() };
    // A credential switch or an expired published catalog must not fall back to
    // the shared cache: another account may have written it.
    if (forceRefresh)
        return discoverModelCache(accessToken, cacheDir, { ...options, forceRefresh: true });
    // The disk snapshot is only a seed. Activation rechecks AvailableModels even
    // when that snapshot is still inside its TTL, and throws so a failed check
    // does not mark the seed as the loaded catalog.
    return revalidateModelCache(accessToken, cacheDir, options);
}
function toolExecutionID(event) {
    const id = event.id ?? event.callID;
    if (!id)
        throw new Error("OpenCode 2.0 tool hook did not provide an execution id");
    return id;
}
function isShellTool(name) {
    return name === "bash" || name === "shell";
}
function eventPayload(event) {
    if (event?.data && typeof event.data === "object")
        return event.data;
    if (event?.properties && typeof event.properties === "object")
        return event.properties;
    return event;
}
function markCompactionAndOptions(event, isCompaction) {
    markCompactionSession(event.sessionID, isCompaction);
    // Keep the request-local flag authoritative. Explicit false prevents a
    // concurrent title/generate/primary request for the same session from
    // inheriting the process-wide fallback marker.
    event.options ??= {};
    event.options[CURSOR_COMPACTION_OPTION] = isCompaction;
}
/** Every setup sees every Location's asks, so only the last observer releases them on dispose. */
const sharedPermissionCalls = processShared("opencode2-permission-calls.v1", () => ({
    calls: new Map(),
    observers: 0,
}));
// A replacement setup may start after another observer recorded the decline.
// Keep this bounded terminal evidence across setups and separate module graphs.
const refusals = processShared("opencode2-tool-refusals.v1", () => new Map());
const plugin = {
    id: "cursor.provider",
    server: CursorPlugin,
    setup: async (ctx) => {
        const cacheDir = opencodeGlobalCacheDir();
        const workspaceRoot = ctx.location?.directory || process.cwd();
        // CreatePlan writes where OpenCode 2.0's Plan agent keeps plan files.
        // OpenCode 2.0 sets a plugin up once per location instance and again on a
        // plugin reload, then disposes older setups: each cleanup removes only
        // what its own setup installed.
        const disposeNativePlansDir = setNativePlansDir(opencode2PlanDir());
        let disposeHostAgentModeSwitch;
        trace(`opencode2 plugin: setup directory=${workspaceRoot}`);
        const hasShellEnvHook = typeof ctx.shell?.hook === "function";
        const permissionCalls = new Map();
        const rememberRefusal = (id, refusal) => {
            refusals.delete(id);
            refusals.set(id, refusal);
            while (refusals.size > 512)
                refusals.delete(refusals.keys().next().value);
        };
        let observingPermissions = false;
        const observePermissionCalls = () => {
            observingPermissions = true;
            sharedPermissionCalls.observers++;
            for (const [id, call] of sharedPermissionCalls.calls)
                permissionCalls.set(id, call);
        };
        const releasePermissionCalls = () => {
            permissionCalls.clear();
            if (!observingPermissions)
                return;
            observingPermissions = false;
            if (--sharedPermissionCalls.observers > 0)
                return;
            for (const call of sharedPermissionCalls.calls.values())
                releaseCursorShellEnv(call.callID);
            sharedPermissionCalls.calls.clear();
        };
        const forgetPermissionCall = (id) => {
            permissionCalls.delete(id);
            sharedPermissionCalls.calls.delete(id);
        };
        const toolLifecycle = (event) => {
            const payload = eventPayload(event);
            if (event?.type === "permission.asked" && payload?.source?.type === "tool"
                && typeof payload.source.id === "string" && payload.source.id.startsWith("cursor_")
                && typeof payload.id === "string" && typeof payload.sessionID === "string") {
                const call = { sessionID: payload.sessionID, callID: payload.source.id };
                permissionCalls.set(payload.id, call);
                sharedPermissionCalls.calls.set(payload.id, call);
            }
            else if (event?.type === "permission.replied") {
                const call = permissionCalls.get(payload?.requestID);
                if (!call || call.sessionID !== payload?.sessionID)
                    return;
                forgetPermissionCall(payload.requestID);
                if (payload.reply === "reject") {
                    rememberRefusal(call.callID, "rejected");
                    releaseCursorShellEnv(call.callID);
                    // Native rejection also rejects the session's other pending requests.
                    for (const [id, pending] of permissionCalls)
                        if (pending.sessionID === call.sessionID) {
                            rememberRefusal(pending.callID, "rejected");
                            releaseCursorShellEnv(pending.callID);
                            forgetPermissionCall(id);
                        }
                }
            }
            else if ((event?.type === "session.tool.failed" || event?.type === "session.tool.success")
                && typeof payload?.id === "string") {
                if (event.type === "session.tool.failed")
                    releaseCursorShellEnv(payload.id);
                for (const [id, call] of permissionCalls)
                    if (call.callID === payload.id && call.sessionID === payload.sessionID) {
                        forgetPermissionCall(id);
                    }
            }
            else if (event?.type === "session.deleted") {
                for (const [id, call] of permissionCalls)
                    if (call.sessionID === payload?.sessionID) {
                        releaseCursorShellEnv(call.callID);
                        forgetPermissionCall(id);
                    }
            }
        };
        // Set once the host event stream is open; a switch waits on it below.
        let hostEventsObserved = false;
        if (typeof ctx.session.switchAgent === "function") {
            const switchAgent = ctx.session.switchAgent;
            const continueTurn = typeof ctx.session.synthetic === "function"
                ? ctx.session.synthetic
                : typeof ctx.session.prompt === "function"
                    ? ctx.session.prompt
                    : undefined;
            disposeHostAgentModeSwitch = setHostAgentModeSwitch(async ({ sessionID, agent }) => {
                // OpenCode answers a plan/build switch with a synthetic note from an
                // event subscriber. Continuing before that note is enqueued lets it
                // miss the first step's promotion, so the host writes its per-request
                // copy too and both land at the next step. Wait for the host's note.
                const reaction = continueTurn && hostEventsObserved
                    ? waitForHostSwitchReaction(sessionID, agent, HOST_SWITCH_REACTION_TIMEOUT_MS)
                    : undefined;
                try {
                    await switchAgent({ sessionID, agent });
                }
                catch (error) {
                    reaction?.cancel();
                    throw error;
                }
                // switchAgent only publishes AgentSelected and leaves the session idle.
                // Continue under the new agent the same way OpenCode 1.x promptAsync does.
                if (continueTurn) {
                    if (reaction) {
                        trace(`host-agent-mode: ${await reaction.reacted ? "host enqueued its" : "no host"} switch note ` +
                            `sessionID=${sessionID} agent=${agent}`);
                    }
                    await continueTurn({
                        sessionID,
                        text: hostAgentSwitchPromptText(agent),
                    });
                }
            }, {
                ...(continueTurn ? { resumesTurn: true } : {}),
                select: async ({ sessionID, agent }) => { await switchAgent({ sessionID, agent }); },
                accepts: ({ hostAgent, agent }) => hostAgent !== agent,
            });
        }
        const registrations = [];
        const track = async (p) => {
            registrations.push(await p);
        };
        let models = [];
        const nativeMedia = parseNativeMedia(ctx.options?.nativeMedia);
        let wireModels = new Map();
        const attachmentTarget = (id) => {
            const wire = wireModels.get(id);
            if (wire)
                return { wire, limits: attachmentLimits() };
        };
        let sourceConnection;
        let disposed = false;
        let inventoryPublished = false;
        let candidateInventory;
        // ── Credentials ─────────────────────────────────────────
        await track(ctx.integration.transform(applyCursorIntegration));
        // OpenCode 2.x session/runner/llm.ts resolves the session model first:
        // primary for automatic, overflow and precompute, compaction with the
        // selected agent for /compact. Only then can selectModel resolve the
        // global compaction agent. Track the active resolution per Location and
        // session, so agent defaults, switches and aliases need no history guess.
        // That resolution always precedes the summary's. An execution's end event
        // can arrive after the next turn has resolved, so it must not clear this.
        const nativeCompaction = /^(1|true)$/i.test(process.env.CURSOR_OPENCODE2_NATIVE_COMPACTION ?? "");
        const cursorPrimaries = new Map();
        const hostModels = ctx.model;
        if (hostModels) {
            try {
                await track(ctx.session.hook("experimental.model.resolve", async (event) => {
                    const ref = event.model;
                    if (nativeCompaction) {
                        const summary = event.kind === "compaction" && event.agent === "compaction";
                        if (event.kind === "primary" || (event.kind === "compaction" && !summary)) {
                            if (ref.providerID === CURSOR_PROVIDER_ID)
                                cursorPrimaries.set(event.sessionID, event);
                            else
                                cursorPrimaries.delete(event.sessionID);
                        }
                        else if (summary && ref.providerID !== CURSOR_PROVIDER_ID) {
                            // Request the complete session selection. The host resolves
                            // only same-provider overrides, so selectModel uses the
                            // original context model with its own credentials and hooks.
                            const primary = cursorPrimaries.get(event.sessionID);
                            if (primary)
                                event.model = { ...primary.model };
                        }
                    }
                    // Keep the picker and saved labels unchanged. An explicit variant
                    // in the host's effective catalog takes priority over an alias.
                    if (ref.providerID !== CURSOR_PROVIDER_ID || !ref.variant || !/^[a-z][a-z0-9.-]*$/.test(ref.variant))
                        return;
                    const listed = await hostModels.list().catch((error) => {
                        trace(`opencode2 variants: model lookup failed: ${String(error)}`);
                        return undefined;
                    });
                    const model = listed?.data.find(({ providerID, id }) => providerID === ref.providerID && id === ref.id);
                    if (!model)
                        return;
                    const variant = shortVariantAliases(model.variants, model.limit.context).get(ref.variant);
                    if (variant)
                        event.model = { ...ref, variant };
                }, nativeCompaction ? undefined : { providerID: CURSOR_PROVIDER_ID }));
            }
            catch (error) {
                // Earlier hosts can still select the display IDs.
                trace(`opencode2 variants: model resolve hook unavailable: ${String(error)}`);
            }
        }
        // ── Provider inventory (in-memory `editor.add`) ─────────────────────
        // Transform replays on provider.reload(). Skip while `models` is empty so
        // the first registration is a no-op; discovery/cache then reload.
        await track(ctx.provider.transform((editor) => {
            if (disposed)
                return;
            const candidate = candidateInventory?.current() ? candidateInventory : undefined;
            const wires = applyCursorProviderInventory(editor, candidate?.models ?? models, candidate ? candidate.connection : sourceConnection, nativeMedia);
            // The host can discard a transform after editor.add. Only published
            // inventories may take ownership of an attachment from the host.
            if (candidate)
                candidate.wires = wires;
            else
                wireModels = wires;
        }));
        const publishModels = async (next, current) => {
            const connection = await ctx.integration.connection.active(CURSOR_INTEGRATION_ID).catch((error) => {
                // Connection metadata is optional for inventory publication; Run auth
                // still resolves and validates the current credential independently.
                trace(`opencode2 models: connection lookup failed; publishing without sourceConnection: ${String(error)}`);
                return undefined;
            });
            if (!current())
                return false;
            const candidate = { models: next, connection, current };
            candidateInventory = candidate;
            try {
                await ctx.provider.reload();
                if (!current())
                    return false;
                models = next;
                wireModels = candidate.wires ?? new Map();
                sourceConnection = connection;
                inventoryPublished = true;
                return true;
            }
            finally {
                // A failed, expired or superseded reload must not change later replays.
                if (candidateInventory === candidate)
                    candidateInventory = undefined;
            }
        };
        // Bound cache publication too: a stalled host reload must not hang setup.
        const readinessStartedAt = Date.now();
        try {
            await withAbortDeadline(MODEL_READINESS_TIMEOUT_MS, modelReadinessTimeout, async (signal) => {
                const cached = await readCache(cacheDir);
                if (cached?.models.length && !signal.aborted) {
                    await publishModels(cached.models, () => !disposed && !signal.aborted);
                }
            });
        }
        catch (error) {
            trace(`opencode2 models: cache publication failed: ${String(error)}`);
        }
        // ── AI SDK wiring ────────────────────────────────────────
        const createHostSdk = (providerID, hostOptions) => createSdk({
            name: providerID || CURSOR_PROVIDER_ID,
            // Per-request workspace comes from the session's directory header.
            workspaceRoot,
            cacheDir,
            ...hostOptions,
            nativeMedia: providerID === CURSOR_PROVIDER_ID ? nativeMedia : undefined,
            // Resolve the current login for every Run, including during compaction.
            getAccessToken: (request) => requireCursorAccessToken(ctx.integration, request),
            defaultDialect: OPENCODE_2_TOOL_DIALECT,
        });
        await track(ctx.aisdk.hook("sdk", async (event) => {
            if (!isCursorPackage(event.package, event.model.providerID))
                return;
            // Replace the generic loader's SDK, which may have captured a token.
            event.sdk = createHostSdk(event.model.providerID, event.options);
        }));
        await track(ctx.aisdk.hook("language", (event) => {
            if (event.model.providerID !== CURSOR_PROVIDER_ID)
                return;
            if (!event.language && typeof event.sdk?.languageModel === "function") {
                // `modelID` is the Cursor wire id; `id` may be a synthetic long-context entry.
                event.language = event.sdk.languageModel(event.model.modelID || event.model.id);
            }
        }));
        // ── Web search ───────────────────────────────────────────
        // Publish an OpenCode 2.0 `websearch` provider (`{url,title,content,time}`).
        // The classic entrypoint owns the permission-aware `custom_websearch`
        // fallback; 2.0's public plugin tool context cannot request permission.
        if (ctx.websearch) {
            await track(ctx.websearch.transform((draft) => {
                draft.add({
                    id: "cursor-exa",
                    name: "Exa",
                    execute: async (input, context) => {
                        const output = await fetchOpenCodeWebSearchText({ query: input.query }, context.signal);
                        return parseExaWebSearchResults(output);
                    },
                });
            }));
        }
        // This editor is shared by every provider at the location. Only register
        // our own tools here; OpenCode places MCP tools when it snapshots a request.
        await track(ctx.tool.transform((draft) => {
            // OpenCode 2 dropped host todowrite/todoread. Off by default
            // (`CURSOR_OPENCODE2_TODOS=1`/`true` force-enables). When on, register
            // them as direct catalog tools (`codemode: false` + output schema) if
            // the host does not already own those names. When off, register none.
            registerTodoTools(draft, ctx);
            registerCursorImageSaveTool(draft, ctx);
        }));
        // ── Shell timeout wrapper ────────────────────────────────
        await track(ctx.tool.hook("execute.before", async (event) => {
            if (!isShellTool(event.tool) || typeof event.input !== "object" || event.input === null)
                return;
            const executionID = toolExecutionID(event);
            const input = event.input;
            prepareCursorShellArgs(executionID, input, {
                deferToShellHook: hasShellEnvHook,
                preferWrapperCommand: !hasShellEnvHook,
            });
            if (hasShellEnvHook)
                await armCursorShellCreate(executionID, event);
        }));
        await track(ctx.tool.hook("execute.after", (event) => {
            const executionID = toolExecutionID(event);
            if (event.status === "error") {
                const refusal = nativeToolRefusal(event.error);
                if (refusal)
                    rememberRefusal(executionID, refusal);
            }
            else
                refusals.delete(executionID);
            if (!isShellTool(event.tool))
                return;
            try {
                if (event.status !== "completed") {
                    if (event.status === "error")
                        captureCursorShellFailure(executionID, event.error);
                    return;
                }
                const result = event.result;
                // V1: `output` is the model-facing string. V2: `output` is structured
                // per-tool output (shell: `{ output: string, ... }`) and the
                // model-facing text lives on `content`. Sanitize every string
                // location; non-strings pass through via the guards in shell-timeout.
                // Merge structured shell fields (shellID / pid / status) so a host
                // background-at-timeout can be classified without relying on text alone.
                const captureMeta = mergeShellCaptureMetadata(result.metadata, result.output && typeof result.output === "object"
                    ? result.output
                    : undefined);
                if (typeof result.output === "string") {
                    result.output = captureCursorShellResult(executionID, result.output, captureMeta);
                }
                else if (result.output && typeof result.output === "object") {
                    const structured = result.output;
                    if (typeof structured.output === "string") {
                        structured.output = captureCursorShellResult(executionID, structured.output, captureMeta);
                    }
                }
                if (typeof result.content === "string") {
                    result.content = sanitizeRegisteredCursorShellOutput(executionID, result.content);
                }
                else if (Array.isArray(result.content)) {
                    result.content = result.content.map((item) => {
                        if (!item || typeof item !== "object")
                            return item;
                        const content = item;
                        if (content.type !== "text" || typeof content.text !== "string")
                            return item;
                        return {
                            ...content,
                            text: sanitizeRegisteredCursorShellOutput(executionID, content.text),
                        };
                    });
                }
                else if (typeof result.output === "string" && result.content === undefined) {
                    result.content = result.output;
                }
                if (result.metadata && typeof result.metadata === "object") {
                    const metadata = result.metadata;
                    if (typeof metadata.output === "string") {
                        metadata.output = sanitizeRegisteredCursorShellOutput(executionID, metadata.output);
                    }
                }
            }
            finally {
                releaseCursorShellEnv(executionID);
            }
        }));
        if (ctx.shell) {
            await track(ctx.shell.hook("create.before", (event) => {
                prepareCursorShellCreate(event);
            }));
        }
        const rememberSessionDirectory = async (sessionID) => {
            try {
                const info = await ctx.session.get({ sessionID });
                markSessionDirectory(sessionID, info.location.directory);
            }
            catch (error) {
                // Best effort — falls back to the static workspaceRoot above.
                trace(`session directory: session.get failed sessionID=${sessionID}: ${String(error)}`);
            }
        };
        /**
         * Cursor's own summary for an OpenCode 2 compaction (`summarize_action`).
         * Never throws (a rejected hook is a defect in OpenCode); a declined or
         * failed call marks the request so the host's model call fails at once.
         */
        const answerCursorCompaction = async (event) => {
            const providerOptions = { ...event.options };
            delete providerOptions[CURSOR_COMPACTION_HOOK_OPTION];
            delete providerOptions[CURSOR_COMPACTION_FAILURE_OPTION];
            delete providerOptions[CURSOR_COMPACTION_CODE_OPTION];
            event.options = { ...providerOptions };
            let phase = "model-resolution";
            try {
                const context = ctx.session.context
                    ? await ctx.session.context({ sessionID: event.sessionID }).catch(() => undefined)
                    : undefined;
                if (isBackgroundCompaction(event.messages, context, CURSOR_PROVIDER_ID)) {
                    // A background precompute runs beside the live step; Cursor summarizes
                    // in the background itself, as for Cursor CLI. OpenCode stops asking
                    // after two declines until the next compaction.
                    event.options[CURSOR_COMPACTION_HOOK_OPTION] = "declined";
                    return;
                }
                // OpenCode's hook supplies the selection, not the constructed SDK.
                // Resolve the effective catalog entry every time. A language hook for
                // another variant can run last, or the host can reuse its cached SDK.
                const { providerID, id, variant: selected } = event.model;
                const listed = await hostModels?.list();
                const model = listed?.data.find((item) => item.providerID === providerID && item.id === id);
                if (!model)
                    throw new Error(`Cursor compaction model ${id} is missing from the host catalog`);
                const variantID = selected === "default" ? undefined : selected;
                const variant = model.variants.find((item) => item.id === variantID);
                if (variantID && !variant)
                    throw new Error(`Cursor compaction variant ${variantID} is missing from the host catalog`);
                const { data: provider } = await ctx.provider.get({ providerID });
                const settings = compactionModelSettings(provider.settings, model.settings, variant?.settings);
                const headers = new Headers(provider.headers);
                for (const source of [model.headers, variant?.headers]) {
                    for (const [name, value] of Object.entries(source ?? {}))
                        headers.set(name, value);
                }
                headers.delete("authorization");
                const language = createHostSdk(providerID, {
                    ...settings,
                    headers: Object.fromEntries(headers),
                }).languageModel(model.modelID || model.id);
                const directory = getSessionDirectory(event.sessionID);
                phase = "summary-run";
                const { summary } = await summarizeThroughModel(language, {
                    prompt: hookPrompt(event.system, event.messages),
                    headers: {
                        "x-opencode-session-id": event.sessionID,
                        ...(directory ? { "x-opencode-directory": encodeURIComponent(directory) } : {}),
                    },
                    providerOptions: {
                        cursor: {
                            ...modelRequestSettings(settings),
                            ...providerOptions,
                            [CURSOR_COMPACTION_OPTION]: true,
                            [CURSOR_COMPACTION_HOOK_OPTION]: "hook",
                        },
                    },
                });
                // No `keepID`: Cursor summarized the whole conversation, and OpenCode
                // keeps its own verbatim tail for every other model.
                event.result = { summary };
                trace(`compaction hook: answered sessionID=${event.sessionID} variant=${event.model.variant ?? "-"} ` +
                    `chars=${summary.length}`);
            }
            catch (error) {
                const failure = compactionFailure(error, phase);
                event.options[CURSOR_COMPACTION_HOOK_OPTION] = "failed";
                event.options[CURSOR_COMPACTION_FAILURE_OPTION] = failure;
                const code = compactionCode(error);
                if (code)
                    event.options[CURSOR_COMPACTION_CODE_OPTION] = code;
                trace(`compaction hook: summary failed sessionID=${event.sessionID} reason=${failure}: ${error instanceof Error ? error.message : String(error)}`);
            }
        };
        if (nativeMedia) {
            await track(ctx.session.hook("prompt", event => admitAttachments(ctx, event, nativeMedia, attachmentTarget)));
        }
        let refreshModelsOnContext;
        await track(ctx.session.hook("context", async (event) => {
            // Count turns as activity even when the event stream is unavailable.
            refreshModelsOnContext?.();
            event.messages = preserveNativeToolResults(event.messages, refusals, event.model?.providerID);
            // Cursor's provider options are request-level; other providers'
            // protocols validate or forward them as unknown parameters.
            if (event.model?.providerID !== CURSOR_PROVIDER_ID)
                return;
            if (event.agent !== "compaction") {
                const target = nativeMedia && attachmentTarget(event.model.id);
                await includeAttachments(ctx, event, nativeMedia, target?.wire, target?.limits);
                if (nativeMedia && target) {
                    const access = nativeAccess(nativeMedia, target.wire);
                    selectTurnVideos(event, target.wire, target.limits, access.video, access.pdf);
                }
            }
            markCompactionAndOptions(event, event.agent === "compaction");
            event.options ??= {};
            event.options[CURSOR_HOST_AGENT_OPTION] = event.agent;
            await awaitHostHistoryRewrite(opencodeGlobalCacheDir(), event.sessionID);
            delete event.options[CURSOR_SESSION_EDITS_DENIED_OPTION];
            delete event.options[CURSOR_SESSION_PERMISSIONS_UNAVAILABLE_OPTION];
            // A compaction that delivers a plan approval applies the held turn's
            // rules. Its own session read stays best effort and reads none, like
            // the classic plugin.
            if (event.agent === "compaction") {
                await rememberSessionDirectory(event.sessionID);
                return;
            }
            const info = await loadSessionForPermissions(() => ctx.session.get({ sessionID: event.sessionID })).catch(() => undefined);
            if (!info) {
                event.options[CURSOR_SESSION_PERMISSIONS_UNAVAILABLE_OPTION] = true;
                return;
            }
            markSessionDirectory(event.sessionID, info.location.directory);
            event.options[CURSOR_SESSION_EDITS_DENIED_OPTION] = sessionRulesDenyEdits(info.permissions);
        }));
        // The session mark lives in module state, and OpenCode re-evaluates a local
        // plugin's module graph per Location, so the copy running the model may not
        // hold it. The header travels with the request (AI SDK
        // `callOptions.headers` → `resolveSessionWorkspaceRoot`) and never reaches
        // Cursor. Only a successful lookup updates the mark; on failure keep the
        // last known session directory ahead of this Location's static root.
        // Scoped by the host to this provider: other providers' requests never
        // reach the callback, so the header cannot leak to their endpoints.
        // Skill files for RequestContext path-desc `agent_skills` (see context/skills.ts).
        const rememberSkillFiles = async () => {
            if (!ctx.skill)
                return;
            try {
                const listed = await ctx.skill.list();
                // skill.list is bound to this plugin Location. A session may have
                // moved; never relabel this catalog with the session's new directory.
                rememberHostSkillFiles(listed.location.directory, listed.data);
            }
            catch (error) {
                trace(`model.request: skill.list failed: ${String(error)}`);
            }
        };
        await track(ctx.session.hook("model.request", async (event) => {
            const current = await ctx.session
                .get({ sessionID: event.sessionID })
                .then((info) => info.location.directory)
                .catch((error) => {
                trace(`model.request: session.get failed sessionID=${event.sessionID}: ${String(error)}`);
                return undefined;
            });
            markSessionDirectory(event.sessionID, current);
            const directory = current ?? getSessionDirectory(event.sessionID) ?? ctx.location?.directory;
            if (!directory)
                return;
            await rememberSkillFiles();
            event.headers = {
                ...event.headers,
                "x-opencode-directory": encodeURIComponent(directory),
            };
        }, { providerID: CURSOR_PROVIDER_ID }));
        await track(ctx.session.hook("compaction", async (event) => {
            event.messages = preserveNativeToolResults(event.messages, refusals, event.model?.providerID);
            if (event.model?.providerID !== CURSOR_PROVIDER_ID)
                return;
            markCompactionAndOptions(event, true);
            await rememberSessionDirectory(event.sessionID);
            await answerCursorCompaction(event);
        }));
        await track(ctx.session.hook("generate", async (event) => {
            event.messages = preserveNativeToolResults(event.messages, refusals, event.model?.providerID);
            if (event.model?.providerID !== CURSOR_PROVIDER_ID)
                return;
            markCompactionAndOptions(event, false);
            // OpenCode 2's `SessionGenerate.generate` (`packages/core/src/session/generate.ts`)
            // runs one-shot generation (e.g. `warming` pings, `/btw`) without
            // mutating session history or executing tool calls.
            event.options ??= {};
            event.options[CURSOR_SESSION_GENERATE_OPTION] = true;
            await rememberSessionDirectory(event.sessionID);
        }));
        await track(ctx.session.hook("title", async (event) => {
            event.messages = preserveNativeToolResults(event.messages, refusals, event.model?.providerID);
            if (event.model?.providerID !== CURSOR_PROVIDER_ID)
                return;
            markCompactionAndOptions(event, false);
            await rememberSessionDirectory(event.sessionID);
        }));
        // ── Model discovery ────────────────────────────────────────
        let credentialGeneration = 0;
        let loadedCredentialGeneration = 0;
        // Keep the published catalog's original age, even when it came from disk.
        let loadedCatalog;
        // A failed activation recheck keeps the seed visible, but that seed is not
        // authoritative: retry after backoff even while its timestamp is still fresh.
        let catalogNeedsRecheck = false;
        let refreshRetryAt = 0;
        let refreshRetryDelayMs = 0;
        let ensureInflight;
        const resetRefreshBackoff = () => {
            refreshRetryAt = 0;
            refreshRetryDelayMs = 0;
        };
        const noteRefreshFailure = () => {
            if (!loadedCatalog)
                return;
            refreshRetryDelayMs = Math.min(Math.max(refreshRetryDelayMs * 2, MODEL_REFRESH_RETRY_MIN_MS), MODEL_REFRESH_RETRY_MAX_MS);
            refreshRetryAt = Date.now() + refreshRetryDelayMs;
        };
        const ensureModels = (timeoutMs = MODEL_READINESS_TIMEOUT_MS) => {
            if (disposed)
                return Promise.resolve();
            if (loadedCatalog && Date.now() < refreshRetryAt)
                return Promise.resolve();
            if (loadedCatalog && !catalogNeedsRecheck && isCacheFresh(loadedCatalog))
                return Promise.resolve();
            // If credentials change during an existing discovery, wait for that
            // attempt and immediately run again. The generation check prevents the
            // older attempt from suppressing the account-scoped refresh.
            if (ensureInflight)
                return ensureInflight;
            let attemptGeneration = credentialGeneration;
            ensureInflight = withAbortDeadline(timeoutMs, modelReadinessTimeout, async (signal) => {
                while (!disposed && !signal.aborted) {
                    const generation = attemptGeneration = credentialGeneration;
                    const current = () => !disposed && !signal.aborted && credentialGeneration === generation;
                    // Once loaded, only an authoritative response can replace the catalog:
                    // another Location may have since written to the shared cache.
                    const forceRefresh = !!loadedCatalog || loadedCredentialGeneration !== generation;
                    let token;
                    let loaded;
                    try {
                        // Preserve auth failures; only a missing connection is normal startup.
                        token = await requireCursorAccessToken(ctx.integration);
                        if (!current())
                            continue;
                        loaded = await loadModels(cacheDir, token, forceRefresh);
                    }
                    catch (error) {
                        if (!current())
                            continue;
                        if (error instanceof CursorAuthError && error.code === "no_credential") {
                            trace("opencode2 models: no Cursor credential; connect Cursor first");
                            noteRefreshFailure();
                            return;
                        }
                        // Keep a seed the host already showed. Do not treat that seed as a
                        // successful recheck, and do not adopt the shared cache after a
                        // credential switch.
                        if (!forceRefresh) {
                            const cached = await readCache(cacheDir);
                            if (cached?.models.length && current()) {
                                loadedCatalog = cached;
                                catalogNeedsRecheck = true;
                                noteRefreshFailure();
                                trace(`opencode2 models: recheck failed; keeping cached count=${cached.models.length}`);
                                return;
                            }
                        }
                        throw error;
                    }
                    if (!current())
                        continue;
                    try {
                        if (!await publishModels(loaded.models, current))
                            continue;
                    }
                    catch (error) {
                        if (!current())
                            continue;
                        throw error;
                    }
                    // A newer credential event arrived while this request was in flight.
                    // Keep the state dirty so the loop uses the latest token.
                    if (!current())
                        continue;
                    loadedCredentialGeneration = generation;
                    loadedCatalog = loaded;
                    catalogNeedsRecheck = false;
                    if (isCacheFresh(loaded)) {
                        resetRefreshBackoff();
                    }
                    else {
                        // Startup can fall back to an expired disk snapshot.
                        noteRefreshFailure();
                        trace(`opencode2 models: using an expired catalog count=${loaded.models.length}`);
                    }
                    void resolveAgentUrl(token, {
                        apiBaseURL: cursorApiBaseURL(),
                        telemetryEnabled: cursorGetServerConfigTelemetryEnabled(),
                    }).catch(() => { });
                    trace(`opencode2 models: ready count=${loaded.models.length}`);
                    return;
                }
            }).catch((error) => {
                // The deadline rejects outside the loop; a superseded attempt must
                // not back off discovery for the new credential.
                if (!disposed && credentialGeneration === attemptGeneration)
                    noteRefreshFailure();
                throw error;
            }).finally(() => { ensureInflight = undefined; });
            return ensureInflight;
        };
        const refreshModels = () => {
            void ensureModels().catch((error) => {
                trace(`opencode2 models: discovery/publication failed: ${String(error)}`);
            });
        };
        refreshModelsOnContext = refreshModels;
        const RETRY_INTERVAL_MS = 3_000;
        const RETRY_WINDOW_MS = 300_000;
        const startedAt = Date.now();
        const retry = setInterval(() => {
            if (loadedCatalog || Date.now() - startedAt > RETRY_WINDOW_MS) {
                clearInterval(retry);
                return;
            }
            refreshModels();
        }, RETRY_INTERVAL_MS);
        retry.unref?.();
        // ── Usage limits ────────────────────────────────────────
        const usage = await registerCursorUsage(ctx).catch((error) => {
            // Usage is a display aid: a host that refuses the RPC keeps the provider.
            trace(`opencode2 usage: rpc registration failed: ${errorMessage(error)}`);
            return undefined;
        });
        if (usage)
            registrations.push(usage);
        const onCredentialSwitch = () => {
            loadedCatalog = undefined;
            catalogNeedsRecheck = false;
            resetRefreshBackoff();
            credentialGeneration++;
            usage?.credentialChanged();
        };
        const onHostEvent = (event) => {
            toolLifecycle(event);
            const type = event?.type;
            if (typeof type !== "string")
                return;
            const sessionID = eventPayload(event)?.sessionID;
            if (typeof sessionID !== "string")
                return;
            if (type === "session.deleted")
                cursorPrimaries.delete(sessionID);
            else if (EXECUTION_ENDED.has(type))
                usage?.executionEnded(sessionID);
        };
        // Own the observer before iteration: an iterator can throw synchronously
        // and invoke onStreamClosed before subscribeSessionActivity returns.
        observePermissionCalls();
        const unsubscribe = subscribeSessionActivity(ctx, refreshModels, onCredentialSwitch, onHostEvent, () => {
            hostEventsObserved = false;
            releasePermissionCalls();
        });
        hostEventsObserved = !!unsubscribe && observingPermissions;
        if (!unsubscribe)
            releasePermissionCalls();
        // OpenCode waits for plugin activation before selecting the first model.
        // Cached inventory is already usable; only a cold start needs this barrier.
        if (inventoryPublished)
            refreshModels();
        else
            await ensureModels(Math.max(1, MODEL_READINESS_TIMEOUT_MS - (Date.now() - readinessStartedAt))).catch((error) => {
                trace(`opencode2 models: startup readiness failed: ${String(error)}`);
                // Do not fail setup: the host disables failed plugin revisions, which
                // would remove /connect and prevent credential/network recovery.
                console.warn(`Cursor model discovery/publication failed: ${String(error)}`);
            });
        return async () => {
            disposed = true;
            clearInterval(retry);
            // Still subscribed: a compaction that has just ended may not have reached the observer yet.
            await saveForShutdown();
            unsubscribe?.();
            releasePermissionCalls();
            disposeHostAgentModeSwitch?.();
            disposeNativePlansDir();
            trace(`opencode2 plugin: cleanup directory=${workspaceRoot}`);
            for (const registration of registrations.reverse()) {
                await registration.dispose().catch(() => { });
            }
        };
    },
};
/** Host events that end a session turn (opencode `packages/core/src/plugin/warming.ts`). */
const EXECUTION_ENDED = new Set(["session.execution.succeeded", "session.execution.failed", "session.execution.interrupted"]);
const SHUTDOWN_SAVE_TIMEOUT_MS = 2_000;
const MODEL_READINESS_TIMEOUT_MS = 10_000;
const MODEL_REFRESH_RETRY_MIN_MS = 60_000;
const MODEL_REFRESH_RETRY_MAX_MS = 15 * 60_000;
function modelReadinessTimeout() {
    return new CursorTransportError(`Cursor model discovery/publication timed out after ${MODEL_READINESS_TIMEOUT_MS}ms`, { code: "CURSOR_MODEL_READINESS_TIMEOUT", transient: true, replaySafe: true });
}
/** Save every open turn and committed compaction for the next server start, without holding shutdown up for long. */
async function saveForShutdown() {
    let timer;
    const timedOut = new Promise((resolve) => {
        timer = setTimeout(resolve, SHUTDOWN_SAVE_TIMEOUT_MS);
        timer.unref?.();
    });
    try {
        const receipts = new Promise((resolve) => setImmediate(resolve)).then(settleHostHistoryRewrites);
        await Promise.race([Promise.all([notifyHostInterrupt(undefined, "shutdown"), receipts]), timedOut]);
    }
    finally {
        clearTimeout(timer);
    }
}
/** Upper bound on waiting for the host's note after a native agent switch. */
const HOST_SWITCH_REACTION_TIMEOUT_MS = 1_000;
const switchReactionWaiters = new Map();
function waitForHostSwitchReaction(sessionID, agent, timeoutMs) {
    let settle;
    const reacted = new Promise((resolve) => { settle = resolve; });
    const waiters = switchReactionWaiters.get(sessionID) ?? new Set();
    switchReactionWaiters.set(sessionID, waiters);
    const done = (value) => {
        clearTimeout(timer);
        waiters.delete(waiter);
        if (waiters.size === 0 && switchReactionWaiters.get(sessionID) === waiters)
            switchReactionWaiters.delete(sessionID);
        settle(value);
    };
    const waiter = { agent, reacted: () => done(true), cancel: () => done(false) };
    const timer = setTimeout(() => done(false), timeoutMs);
    timer.unref?.();
    waiters.add(waiter);
    return { reacted, cancel: waiter.cancel };
}
function subscribeSessionActivity(ctx, onEvent, onCredentialSwitch, onToolEvent, onStreamClosed) {
    try {
        const controller = new AbortController();
        const stream = ctx.event.subscribe({ signal: controller.signal });
        if (!stream || typeof stream[Symbol.asyncIterator] !== "function")
            return undefined;
        let stopped = false;
        void (async () => {
            try {
                for await (const event of stream) {
                    if (stopped)
                        break;
                    const payload = eventPayload(event);
                    if (event.type === "session.compaction.ended"
                        && typeof event.id === "string" && typeof payload?.sessionID === "string"
                        && typeof payload.model?.providerID === "string"
                        && payload.model.providerID !== CURSOR_PROVIDER_ID) {
                        void noteHostHistoryRewrite(opencodeGlobalCacheDir(), payload.sessionID, event.id).catch((error) => {
                            trace(`host compaction: persistence failed: ${String(error)}`);
                        });
                    }
                    if (event.type === "shell.exited" && typeof payload?.id === "string") {
                        recordNativeShellExit(payload.id, payload.status, payload.exit);
                    }
                    applySessionActivity(event, onCredentialSwitch);
                    onToolEvent?.(event);
                    onEvent?.();
                }
            }
            finally {
                onStreamClosed?.();
            }
        })().catch(() => { });
        return () => {
            stopped = true;
            controller.abort();
        };
    }
    catch {
        return undefined;
    }
}
function applySessionActivity(event, onCredentialSwitch) {
    const payload = eventPayload(event);
    const info = payload?.info;
    applyHostPromptEvent(sessionActivity, event?.type, payload);
    applyHostToolEvent(sessionActivity, event?.type, payload);
    switch (event?.type) {
        case "credential.switched":
        case "credential.updated": {
            const integrationID = payload?.integrationID;
            if (!integrationID || integrationID === CURSOR_INTEGRATION_ID || integrationID === CURSOR_PROVIDER_ID) {
                onCredentialSwitch?.();
            }
            break;
        }
        case "session.created":
        case "session.updated":
        case "session.forked": {
            const id = payload?.sessionID ?? info?.id;
            const parentID = payload?.parentID ?? info?.parentID;
            if (id) {
                sessionActivity.linkSession(id, parentID);
                if (event.type === "session.created")
                    sessionActivity.recordActivity(id);
            }
            break;
        }
        case "session.deleted": {
            const id = payload?.sessionID ?? info?.id;
            if (id) {
                forgetShellCompletions(id);
                sessionActivity.removeSession(id);
                clearSessionTodos(id);
                forgetEarlySteers(id);
                clearActiveCursorMode(id);
                cancelHostAgentModeSwitch(id);
                for (const waiter of [...(switchReactionWaiters.get(id) ?? [])])
                    waiter.cancel();
            }
            break;
        }
        case "message.updated": {
            const id = payload?.sessionID ?? info?.sessionID;
            if (id)
                sessionActivity.recordActivity(id);
            break;
        }
        case "message.part.updated": {
            const id = payload?.sessionID ?? payload?.part?.sessionID ?? info?.sessionID;
            if (id)
                sessionActivity.recordActivity(id);
            break;
        }
        case "session.usage.updated":
        case "session.usage.recorded": {
            const id = payload?.sessionID;
            if (id)
                sessionActivity.recordActivity(id);
            break;
        }
        case "session.inbox.enqueued": {
            const id = payload?.sessionID;
            if (id)
                sessionActivity.recordActivity(id);
            if (typeof id === "string" && payload?.item?.type === "synthetic") {
                const text = payload.item.payload?.text;
                // OpenCode's Plan plugin owns these reminders. Background notices and
                // an older reminder for the opposite mode do not acknowledge this switch.
                if (typeof text === "string")
                    for (const waiter of [...(switchReactionWaiters.get(id) ?? [])]) {
                        const prefix = isHostPlanAgent(waiter.agent) ? "You are in Plan mode." : "You are NO LONGER in Plan mode.";
                        if (text.startsWith(`<system-reminder>\n${prefix}`))
                            waiter.reacted();
                    }
            }
            const steer = inboxSteer(id, payload?.inboxID, payload?.item);
            if (!steer)
                break;
            if (payload.item.delivery === "steer")
                announceInboxSteer(steer);
            else
                rememberQueuedSteer(steer);
            break;
        }
        case "session.inbox.delivery.changed": {
            const id = payload?.sessionID;
            if (id)
                sessionActivity.recordActivity(id);
            if (payload?.delivery !== "steer" || typeof payload?.inboxID !== "string")
                break;
            const steer = takeQueuedSteer(payload.inboxID);
            if (steer)
                announceInboxSteer(steer);
            break;
        }
        case "session.inbox.delivered":
        case "session.inbox.cancelled": {
            const id = payload?.sessionID;
            if (id)
                sessionActivity.recordActivity(id);
            if (typeof payload?.inboxID !== "string")
                break;
            takeQueuedSteer(payload.inboxID);
            if (event.type === "session.inbox.cancelled" && typeof id === "string")
                forgetEarlySteerOfInbox(id, payload.inboxID);
            break;
        }
        default: {
            // OpenCode 2.0 emits granular `session.*` progress events instead of
            // the V1 `message.updated` family (`session.tool.called/success/failed`,
            // `session.step.*`, `session.text.*`, `session.execution.*`, ...). Any of
            // them proves the session is alive and renews a pending-tool lease.
            const type = typeof event?.type === "string" ? event.type : "";
            if (type.startsWith("session.") && type !== "session.deleted") {
                const id = payload?.sessionID ?? info?.sessionID ?? info?.id;
                if (id)
                    sessionActivity.recordActivity(id);
                if (id && type === "session.execution.interrupted") {
                    void notifyHostInterrupt(id, typeof payload?.reason === "string" ? payload.reason : "user", typeof event.created === "number" ? event.created : Date.now());
                }
            }
            break;
        }
    }
}
/** A plain-text user message; one with files or skills reaches the prompt in another shape. */
function inboxSteer(sessionID, inboxID, item) {
    if (typeof sessionID !== "string" || !sessionID || typeof inboxID !== "string" || !inboxID)
        return undefined;
    if (item?.type !== "user" || (item.delivery !== "steer" && item.delivery !== "queue"))
        return undefined;
    const prompt = item.payload;
    if (typeof prompt?.text !== "string" || !prompt.text.trim())
        return undefined;
    if (prompt.files?.length || prompt.skills?.length)
        return undefined;
    return { sessionID, inboxID, text: prompt.text };
}
function announceInboxSteer(steer) {
    const taken = announceHostSteer(steer);
    if (taken === undefined)
        return;
    trace(`steer: OpenCode enqueued a mid-step message sessionID=${steer.sessionID} inboxID=${steer.inboxID} ` +
        `chars=${steer.text.length} ${taken ? "injected into the pumping Run" : "left for the next step"}`);
}
export default plugin;
