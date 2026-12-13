export type JSONSchema7 = Record<string, unknown>;
export interface BridgeToolDef {
    name: string;
    description?: string;
    inputSchema: JSONSchema7;
}
export interface BridgeCall {
    /** ACP toolCallId. */
    callId: string;
    toolName: string;
    input: unknown;
}
export type ToolImage = {
    data: string;
    mimeType: string;
};
/** An OpenCode tool result as agy sees it: text plus optional base64 images. */
export type ToolOutcome = {
    text: string;
    isError: boolean;
    images?: ToolImage[];
};
export declare class PendingTools {
    private readonly opts;
    private readonly entries;
    private late;
    constructor(opts: {
        softTimeoutMs: number | null;
        /** Called when the MCP client claims an expected call (agy's tools/call arrived). */
        onClaim?: (callId: string) => void;
    });
    get size(): number;
    has(callId: string): boolean;
    expect(call: BridgeCall): void;
    /** First unclaimed entry for `toolName` with equal input, else the first unclaimed one for `toolName`. */
    private find;
    claim(toolName: string, input: unknown): Promise<ToolOutcome>;
    /**
     * agy's call was refused before reaching OpenCode (invalid input), but OpenCode
     * already saw the tool call and may still run it. Claims the matching entry as
     * soft-timed-out, so OpenCode's result is delivered later as a late result and
     * the entry can never be handed to another call.
     */
    abandon(toolName: string, input: unknown): void;
    /**
     * Marks an unclaimed call as soft-timed-out by id when agy settles the turn
     * after parking it via permission without ever invoking the MCP bridge.
     */
    abandonById(callId: string): boolean;
    private abandonEntry;
    /** Removes an expected call that agy abandoned before ever parking or claiming it. */
    drop(callId: string): boolean;
    resolve(callId: string, outcome: ToolOutcome): boolean;
    rejectAll(text: string): void;
    takeLateResults(): Array<{
        callId: string;
        outcome: ToolOutcome;
    }>;
    requeueLateResults(items: Array<{
        callId: string;
        outcome: ToolOutcome;
    }>): void;
}
export declare class McpBridge {
    readonly token: string;
    private readonly makePair;
    private readonly log;
    private clientSeen;
    private waiters;
    private closed;
    private current;
    private http;
    url: string;
    private constructor();
    static start(opts: {
        tools: BridgeToolDef[];
        pending: PendingTools;
        log?: (msg: string) => void;
    }): Promise<McpBridge>;
    private readBody;
    private handle;
    private markClient;
    waitForClient(timeoutMs: number): Promise<boolean>;
    close(): Promise<void>;
}
