export declare const AGY_ACP_PROVIDER_ID = "google-agy-acp";
export declare const MIN_AGY_VERSION = "1.5.10";
export declare const STARTUP_TIMEOUT_MS = 30000;
export declare const RPC_CONTROL_TIMEOUT_MS = 30000;
export declare const SESSION_CLOSE_TIMEOUT_MS = 5000;
export declare const IDLE_TIMEOUT_MS = 300000;
/** Assumed Gemini implicit prompt-cache TTL; idle turns past this reset cached-prefix attribution. */
export declare const PROMPT_CACHE_TTL_MS = 300000;
/** How long plugin setup waits for the first `agy models` before returning. */
export declare const MODELS_STARTUP_WAIT_MS = 10000;
/** How long `agy models` may run before execFile aborts it. */
export declare const MODELS_EXEC_TIMEOUT_MS = 30000;
export declare const BRIDGE_CONNECT_TIMEOUT_MS = 10000;
/** How long a cancelled agy turn may take to settle before its process is disposed. */
export declare const CANCEL_SETTLE_TIMEOUT_MS = 10000;
export declare const MCP_HARD_TIMEOUT_MS = 180000;
export declare const MCP_SOFT_TIMEOUT_MS = 170000;
/** Env fallback for the bridge soft timeout (ms); the `toolTimeout` provider option wins. */
export declare const AGY_TOOL_TIMEOUT_ENV = "OPENCODE_AGY_TOOL_TIMEOUT_MS";
export declare const MIN_TOOL_TIMEOUT_MS = 1000;
/**
 * agy's 180 s MCP limit has no config key (no `timeout`/`callToolTimeout` field is honoured),
 * so the soft timeout can only be lowered.
 */
export declare const MAX_SOFT_TIMEOUT_MS = 170000;
/**
 * Conservative UTF-8 byte ceiling for a single `session/prompt` payload.
 * agy tail-truncates UserInput steps past 64,000 estimated tokens (~192,000 bytes
 * including wrapper XML), which would drop trailing instructions such as OpenCode's
 * compaction template.
 */
export declare const MAX_PROMPT_BYTES = 160000;
export declare const AGY_PLUGIN_NAME = "opencode-bridge";
export declare const AGY_AGENT_NAME = "opencode";
export declare const AGY_SIDE_AGENT_NAME = "opencode-side";
export declare const BRIDGE_SERVER_KEY = "bridge";
export declare const BRIDGE_SERVER_NAME = "opencode-bridge_bridge";
export declare const BRIDGE_TOOL_NAME = "call_mcp_tool";
export declare const ALLOWED_BUILTINS: ReadonlySet<string>;
export declare const AGY_SPAWN_ARGS: readonly string[];
export declare const AGY_SIDE_SPAWN_ARGS: readonly string[];
export declare const SIDE_POOL_KEY = "\0side";
export declare const BRIDGE_URL_ENV = "AGY_ACP_BRIDGE_URL";
export declare const BRIDGE_TOKEN_ENV = "AGY_ACP_BRIDGE_TOKEN";
export declare const AGY_API_KEY_ENV = "GEMINI_API_KEY";
export declare const AGY_API_KEY_OVERRIDE_ENV = "GOOGLE_API_KEY";
export declare const AGY_ADC_ENV = "AGY_ADC_AUTH";
export declare const MODE_CONFIG_ID = "mode";
export declare const STILL_RUNNING_TEXT = "Still running in OpenCode (waiting on execution or user permission); the result will be sent with the next message.";
export declare const CANCELLED_TEXT = "Cancelled by user";
export declare const SESSION_HEADER = "x-opencode-session-id";
export declare const KIND_HEADER = "x-opencode-request-kind";
export declare const FORK_HEADER = "x-opencode-agy-fork-source";
export declare function agyAcpDataDir(env?: NodeJS.ProcessEnv, platform?: NodeJS.Platform): string;
export declare function agyMcpSchemaDir(home?: string): string;
