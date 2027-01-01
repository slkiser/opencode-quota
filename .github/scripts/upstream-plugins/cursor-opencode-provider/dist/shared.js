export const CURSOR_API_HOST = "api2.cursor.sh";
export const CURSOR_WEBSITE_HOST = "cursor.com";
/**
 * Production OAuth client id Cursor's IDE sends on `POST /oauth/token`
 * (Cursor 3.17.19 `workbench.desktop.main.js`, `cursorCreds.authClientId` for
 * `backendUrl` `https://api2.cursor.sh`). The IDE's non-production id is not
 * used: a custom `CURSOR_API_BASE_URL` keeps this one.
 */
export const CURSOR_OAUTH_CLIENT_ID = "KbZUR41cY7W6zRSdpSUJ7I7mLYBKOCmB";
export const FALLBACK_CLIENT_VERSION = "cli-2026.07.09-a3815c0";
export const CURSOR_PROVIDER_ID = "cursor";
/**
 * OpenCode 1.x: the variant the user's message names, set only when the model
 * no longer offers it. The host then sends no variant at all, so the provider
 * ends the turn instead of running the model's default.
 */
export const CURSOR_DROPPED_VARIANT_OPTION = "cursorDroppedVariant";
/** Private provider option injected by the OpenCode plugin for summary turns. */
export const CURSOR_COMPACTION_OPTION = "opencodeCompaction";
/**
 * OpenCode 2.x `session.generate` (`packages/core/src/session/generate.ts`,
 * `packages/core/src/session.ts:236`): one-shot text generation from current
 * session context (e.g. `warming` pings and `/btw`) without mutating session
 * history or running a tool loop.
 */
export const CURSOR_SESSION_GENERATE_OPTION = "opencodeSessionGenerate";
/** OpenCode host rebuilt its history without a provider compaction turn. */
export const CURSOR_HISTORY_REWRITE_OPTION = "opencodeHistoryRewrite";
/**
 * OpenCode 2's compaction hook already answered (or declined) this compaction:
 * `"declined"` (or a reason) makes the host's model call that follows fail at
 * once, without a Run. `"hook"` marks the hook's own call into the model.
 */
export const CURSOR_COMPACTION_HOOK_OPTION = "opencodeCompactionHook";
/** A safe, fixed failure reason for the host request after a failed compaction hook. */
export const CURSOR_COMPACTION_FAILURE_OPTION = "opencodeCompactionFailure";
/** A safe, fixed refusal code for the host request after a failed compaction hook. */
export const CURSOR_COMPACTION_CODE_OPTION = "opencodeCompactionCode";
/**
 * OpenCode 1.x compaction: which provider gave the session's latest answer
 * before the compaction (`"cursor"`, `"other"`, or `"unknown"` when the
 * session's messages could not be read). Its prompt is a serialized
 * transcript with no assistant messages, so only the host can tell whether
 * another model answered after Cursor's checkpoint.
 */
export const CURSOR_COMPACTION_LATEST_ANSWER_OPTION = "opencodeCompactionLatestAnswer";
/**
 * OpenCode 1.x ordinary turn: which provider wrote the last assistant message
 * of the prompt (`"cursor"` or `"other"`). After a compaction the prompt itself
 * cannot show whether its last answer is one the host kept.
 */
export const CURSOR_LATEST_ANSWER_OPTION = "opencodeLatestAnswer";
/** Ids of the prompt's Cursor calls OpenCode 1.x interrupted; its prompt shows only their error text. */
export const CURSOR_INTERRUPTED_CALLS_OPTION = "opencodeInterruptedCalls";
/**
 * OpenCode 1.x compaction: the tool results of the session's latest Cursor
 * step, read from its messages, as `{ toolCallId, toolName, output }` with an
 * AI SDK `text` or `error-text` output. The compaction ends the held turn with
 * them; the transcript in the compaction prompt carries none as result parts.
 */
export const CURSOR_COMPACTION_TOOL_RESULTS_OPTION = "opencodeCompactionToolResults";
/**
 * OpenCode 1.x compaction: the user messages after the session's latest
 * answer, as `{ text, attempted, parts? }`. `attempted` means the host already
 * asked a model to answer it. Keep the parts of those requests for matching
 * and the full text for delivery. A request too large for the tail the host
 * keeps is in no later prompt. A message whose only text is a reminder the
 * host stored on it is not listed.
 */
export const CURSOR_COMPACTION_PENDING_OPTION = "opencodeCompactionPending";
/** Current OpenCode primary agent; used to invalidate incompatible checkpoints. */
export const CURSOR_HOST_AGENT_OPTION = "opencodeHostAgent";
/**
 * The session's last `edit` rule on `*` is deny. Set by the plugin from the
 * session payload; false when no global edit deny applies, absent without a read.
 */
export const CURSOR_SESSION_EDITS_DENIED_OPTION = "opencodeSessionEditsDenied";
/** A session lookup failed twice; planning approval must fail closed, ordinary requests may proceed. */
export const CURSOR_SESSION_PERMISSIONS_UNAVAILABLE_OPTION = "opencodeSessionPermissionsUnavailable";
export const TOKEN_EXPIRY_THRESHOLD_S = 300;
export const RUN_PATH = "/agent.v1.AgentService/Run";
export const AVAILABLE_MODELS_PATH = "/aiserver.v1.AiService/AvailableModels";
export const SERVER_CONFIG_PATH = "/aiserver.v1.ServerConfigService/GetServerConfig";
export const MODEL_CACHE_FILE = "cursor-models.json";
/** Bumped when the on-disk model cache shape/semantics change (forces refetch). */
export const MODEL_CACHE_SCHEMA_VERSION = 6;
export const MODEL_CACHE_TTL_MS = 86_400_000;
export const CONVERSATION_CACHE_DIR = "cursor-conversations";
/** Account usage snapshots shared by every session and process, one file per account. */
export const USAGE_CACHE_DIR = "cursor-usage";
export const CONVERSATION_CACHE_SCHEMA_VERSION = 4;
/** Default retention for a persisted conversation snapshot (24 h). */
export const CONVERSATION_CACHE_TTL_MS = 86_400_000;
/**
 * Operator override for snapshot retention. Snapshots older than this are
 * treated as expired. Abandoned `.tmp` files use the fixed 24 h window.
 */
export const CONVERSATION_CACHE_TTL_ENV = "CURSOR_PROVIDER_CACHE_TTL_MS";
/**
 * Trim surrounding whitespace, then accept decimal digits representing a
 * positive safe integer. Invalid values use the 24 h default.
 */
export function resolveConversationCacheTtlMs(env = process.env) {
    const raw = env[CONVERSATION_CACHE_TTL_ENV]?.trim();
    if (!raw || !/^\d+$/.test(raw))
        return CONVERSATION_CACHE_TTL_MS;
    const parsed = Number(raw);
    return parsed > 0 && Number.isSafeInteger(parsed) ? parsed : CONVERSATION_CACHE_TTL_MS;
}
export const VERSION_CACHE_FILE = "cursor-client-version.json";
export const CONTENT_TYPE_CONNECT_PROTO = "application/connect+proto";
export const CONNECT_PROTOCOL_VERSION = "1";
