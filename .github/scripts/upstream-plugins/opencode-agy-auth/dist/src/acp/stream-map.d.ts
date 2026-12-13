import type { LanguageModelV3FinishReason, LanguageModelV3StreamPart, LanguageModelV3Usage } from "@ai-sdk/provider";
import type { BridgeCall } from "./mcp-bridge";
import type { AcpSessionUpdate, AcpToolCall, AcpUsage, PromptResult } from "./process";
export type ToolCallClass = {
    kind: "bridge";
    call: BridgeCall;
} | {
    kind: "builtin";
    toolName: string;
} | {
    kind: "foreign-mcp";
    serverName: string;
    toolName: string;
} | {
    kind: "violation";
    toolName: string;
};
export type MappedEvent = {
    parts: LanguageModelV3StreamPart[];
    bridgeCall?: BridgeCall;
    violation?: {
        toolName: string;
    };
};
export declare function stripToolSummary(input: unknown): unknown;
export declare function classifyToolCall(tc: AcpToolCall): ToolCallClass;
/**
 * Result for a built-in call agy reports as failed without output. agy does this
 * for every other call of a parallel batch once one call is denied.
 */
export declare function cancelledCallText(toolName: string): string;
export declare class StreamMapper {
    private readonly idPrefix;
    private open?;
    private counter;
    private readonly seen;
    private readonly providerCalls;
    /** agy's final 429 or usage-limit message, set when agy stopped on a quota/rate limit. */
    rateLimit?: string;
    /** Provider-executed calls that failed since agy last wrote text. */
    failedCalls: string[];
    constructor(idPrefix?: string);
    map(update: AcpSessionUpdate): MappedEvent;
    flush(): LanguageModelV3StreamPart[];
    /**
     * Ends the turn: closes the open text block and gives every provider-executed
     * call agy never finished an error result, so OpenCode does not report a
     * missing tool result (agy can drop the update after a denied or aborted call).
     */
    finish(): LanguageModelV3StreamPart[];
    private close;
    private chunk;
    private toolCall;
    private toolUpdate;
}
export declare function mapStopReason(r: PromptResult["stopReason"]): LanguageModelV3FinishReason;
export declare function mapUsage(u?: AcpUsage): LanguageModelV3Usage;
