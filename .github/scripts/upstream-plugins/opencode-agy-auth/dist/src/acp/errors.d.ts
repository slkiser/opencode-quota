export type AgyErrorCode = "tos_disabled" | "auth_required" | "missing" | "too_old" | "plugin_install" | "bridge_unreachable" | "crash" | "rate_limited" | "empty_reply" | "invalid_prompt" | "other";
export declare const BRIDGE_NOT_CONNECTED_TEXT = "agy did not connect to the OpenCode tool bridge. Check that \"agy plugin list\" shows opencode-bridge, then retry.";
export declare const TOS_DISABLED_TEXT = "Google disabled Antigravity access for this account for a Terms of Service violation. Submit an appeal to Google, or switch the google-agy-acp provider to the Gemini API key or Vertex (Agent Platform) method.";
/** Error with a known classification, raised by the provider itself. */
export declare class AgyAcpError extends Error {
    readonly code: AgyErrorCode;
    constructor(code: AgyErrorCode, message: string);
}
export declare function classifyAgyError(e: unknown): {
    code: AgyErrorCode;
    message: string;
};
/** Converts any failure into the Error value carried by an AI SDK `error` stream part. */
export declare function toAgyError(e: unknown): AgyAcpError;
