export type AgyAuthMethod = "oauth-personal" | "oauth-business" | "gemini-api-key" | "agent-platform";
export type AcpContentBlock = {
    type: "text";
    text: string;
} | {
    type: "image";
    data: string;
    mimeType: string;
} | {
    type: "audio";
    data: string;
    mimeType: string;
} | {
    type: "resource";
    resource: {
        uri: string;
        mimeType: string;
        blob: string;
    };
};
/** ACP `agentCapabilities.promptCapabilities`; absent flags mean unsupported. */
export interface AcpPromptCapabilities {
    image?: boolean;
    audio?: boolean;
    embeddedContext?: boolean;
}
/**
 * Replaces media blocks the agent did not advertise with short text notes. Images
 * stay as before when the agent reports no prompt capabilities (agy older than 1.5.27).
 */
export declare function fitPromptBlocks(blocks: AcpContentBlock[], caps: AcpPromptCapabilities | undefined): AcpContentBlock[];
export interface AcpToolCall {
    toolCallId: string;
    name?: string;
    title?: string;
    kind?: string;
    status?: "pending" | "in_progress" | "completed" | "failed";
    rawInput?: unknown;
    rawOutput?: unknown;
    content?: Array<{
        type: "content";
        content: {
            type: "text";
            text: string;
        };
    }>;
}
export type AcpSessionUpdate = {
    sessionUpdate: "agent_message_chunk";
    content: {
        type: string;
        text?: string;
    };
} | {
    sessionUpdate: "agent_thought_chunk";
    content: {
        type: string;
        text?: string;
    };
} | ({
    sessionUpdate: "tool_call";
} & AcpToolCall) | ({
    sessionUpdate: "tool_call_update";
} & AcpToolCall) | {
    sessionUpdate: "usage_update";
    used: number;
    size: number;
    _meta?: {
        antigravity?: {
            turnUsage?: AcpUsage;
        };
    };
} | {
    sessionUpdate: "session_info_update";
    title?: string;
} | {
    sessionUpdate: "available_commands_update";
    availableCommands?: unknown[];
} | {
    sessionUpdate: "current_mode_update";
    currentModeId?: string;
} | {
    sessionUpdate: "plan";
    entries?: unknown[];
};
export interface AcpModelInfo {
    modelId: string;
    name?: string;
    contextLimit?: number;
}
export interface AcpInitializeResult {
    protocolVersion?: number;
    agentCapabilities?: {
        loadSession?: boolean;
        promptCapabilities?: AcpPromptCapabilities;
        sessionCapabilities?: {
            fork?: Record<string, unknown>;
            resume?: Record<string, unknown>;
            close?: Record<string, unknown>;
            [key: string]: unknown;
        };
        [key: string]: unknown;
    };
    authMethods?: Array<{
        id: string;
        name?: string;
    }>;
    [key: string]: unknown;
}
export interface AgyProcessOptions {
    binaryPath: string;
    args?: readonly string[];
    cwd: string;
    env: NodeJS.ProcessEnv;
    startupTimeoutMs?: number;
    idleTimeoutMs?: number;
    controlTimeoutMs?: number;
    closeTimeoutMs?: number;
    authMethod?: AgyAuthMethod;
}
export interface NewSessionParams {
    cwd: string;
    systemPromptAppend?: string;
    modelId?: string;
}
export interface NewSessionResult {
    sessionId: string;
    models: AcpModelInfo[];
    currentModelId?: string;
}
export interface AcpUsage {
    inputTokens?: number;
    outputTokens?: number;
    cachedReadTokens?: number;
    cachedWriteTokens?: number;
    thoughtTokens?: number;
    totalTokens?: number;
}
export interface PromptResult {
    stopReason: "end_turn" | "max_tokens" | "max_turn_requests" | "refusal" | "cancelled";
    usage?: AcpUsage;
}
export interface AcpPermissionOption {
    optionId: string;
    name?: string;
    kind: "allow_once" | "allow_always" | "reject_once" | "reject_always";
}
export interface AcpPermissionRequest {
    sessionId: string;
    toolCall: AcpToolCall;
    options: AcpPermissionOption[];
}
export type AcpPermissionResponse = {
    outcome: {
        outcome: "selected";
        optionId: string;
    } | {
        outcome: "cancelled";
    };
};
export interface AgyExit {
    code: number | null;
    signal: string | null;
    stderrTail: string;
}
export declare function readPackageVersion(fromUrl?: string): string;
/** Returns a copy of `base` carrying the credential agy should use for `authMethod`. */
export declare function applyAgyAuthEnv(base: NodeJS.ProcessEnv, o: {
    authMethod: AgyAuthMethod;
    apiKey?: string;
}): NodeJS.ProcessEnv;
export declare function buildAgyEnv(base: NodeJS.ProcessEnv, o: {
    bridgeUrl?: string;
    bridgeToken?: string;
    authMethod: AgyAuthMethod;
    apiKey?: string;
}): NodeJS.ProcessEnv;
export declare class AgyAcpProcess {
    private readonly child;
    private readonly conn;
    private readonly idleTimeoutMs;
    private readonly controlTimeoutMs;
    private readonly closeTimeoutMs;
    initializeResult: AcpInitializeResult;
    readonly exited: Promise<AgyExit>;
    private readonly updateHandlers;
    private permissionHandler?;
    private idleTimer?;
    private inflightPrompts;
    private hasExited;
    private disposePromise?;
    private constructor();
    static start(opts: AgyProcessOptions): Promise<AgyAcpProcess>;
    get connectionClosed(): boolean;
    get supportsFork(): boolean;
    touch(): void;
    private rpc;
    newSession(p: NewSessionParams): Promise<NewSessionResult>;
    /**
     * Reattaches a session agy persisted earlier (`session/resume` replays no history and keeps the
     * prompt cache). Rejects when agy no longer knows the session.
     */
    resumeSession(sessionId: string, p: NewSessionParams): Promise<NewSessionResult>;
    /**
     * Forks a persisted agy session into a new session UUID that starts with a copy of its
     * structured history. Rejects when agy does not know the source session or returns no id.
     */
    forkSession(sourceSessionId: string, p: NewSessionParams): Promise<NewSessionResult>;
    setModel(sessionId: string, modelId: string): Promise<void>;
    private applySelections;
    prompt(sessionId: string, blocks: AcpContentBlock[]): Promise<PromptResult>;
    cancel(sessionId: string): void;
    closeSession(sessionId: string): Promise<void>;
    onUpdate(sessionId: string, handler: (u: AcpSessionUpdate) => void): () => void;
    onPermissionRequest(handler: (r: AcpPermissionRequest) => AcpPermissionResponse | Promise<AcpPermissionResponse>): void;
    dispose(): Promise<void>;
    private doDispose;
}
export interface PoolEntry {
    dispose(): Promise<void>;
    /** Optional: called once the entry can no longer serve requests; the pool then drops it. */
    onDead?(listener: () => void): void;
}
export declare class AgyProcessPool<T extends PoolEntry> {
    private readonly slots;
    acquire(key: string, fingerprint: string, create: () => Promise<T>): Promise<T>;
    get(key: string): T | undefined;
    release(key: string): Promise<void>;
    disposeAll(): Promise<void>;
}
