import type { LanguageModelV3StreamPart, LanguageModelV3Usage } from "@ai-sdk/provider";
import { McpBridge, PendingTools, type BridgeToolDef } from "./mcp-bridge";
import { AgyAcpProcess, type AcpContentBlock, type AcpModelInfo, type AcpUsage, type AgyAuthMethod, type AgyProcessPool, type NewSessionParams, type PoolEntry, type PromptResult } from "./process";
import type { SessionRecord, SessionStore } from "./session-sync";
import { StreamMapper } from "./stream-map";
/** One resolved credential for a call. `identity` is non-secret (never the raw key). */
export interface AgyAuth {
    method: AgyAuthMethod;
    apiKey?: string;
    identity: string;
}
export interface AgyAcpDeps {
    pool: AgyProcessPool<LiveSession>;
    store: SessionStore;
    agyPath: string;
    cwd: string;
    /** Resolves the working directory for a specific OpenCode session; falls back to `cwd`. */
    resolveCwd?: (sessionID: string) => Promise<string | undefined> | string | undefined;
    env: NodeJS.ProcessEnv;
    /** Resolves the active credential once per call. */
    auth: () => Promise<AgyAuth>;
    ensurePlugin: () => Promise<void>;
    onModels?: (models: AcpModelInfo[]) => void;
    /** Reports the context window size agy advertised in `usage_update.size` for a model. */
    onContextLimit?: (modelId: string, size: number) => void;
    /**
     * Reports the auth outcome of starting agy: `undefined` after a successful
     * `authenticate` + `session/new`, else the auth-required message.
     */
    onAuthStatus?: (failure: string | undefined) => void;
    log: (level: "info" | "warn" | "error", msg: string) => void;
    bridgeConnectTimeoutMs?: number;
    softTimeoutMs?: number;
    cancelSettleTimeoutMs?: number;
    /** agy idle-kill delay (tests); defaults to IDLE_TIMEOUT_MS. */
    idleTimeoutMs?: number;
    /** agy RPC control timeout (tests); defaults to RPC_CONTROL_TIMEOUT_MS. */
    controlTimeoutMs?: number;
    /** Clock function (tests); defaults to Date.now. */
    now?: () => number;
}
export type TurnEvent = {
    kind: "part";
    part: LanguageModelV3StreamPart;
    bridgeCallId?: string;
} | {
    kind: "violation";
    toolName: string;
};
/** Small edge-triggered wake-up primitive. */
declare class Signal {
    private waiters;
    wait(): Promise<void>;
    fire(): void;
}
declare const USAGE_FIELDS: readonly ["inputTokens", "cachedReadTokens", "cachedWriteTokens", "outputTokens", "thoughtTokens"];
type UsageField = (typeof USAGE_FIELDS)[number];
/** One agy `session/prompt`; it can outlive a single doStream (open across tool calls). */
export declare class LiveTurn {
    readonly queue: TurnEvent[];
    readonly mapper: StreamMapper;
    readonly parked: Set<string>;
    /** Bridge `tool-call` parts held until agy parks them via permission or MCP claim. */
    readonly pendingBridgeParts: Map<string, LanguageModelV3StreamPart>;
    readonly signal: Signal;
    settled?: {
        result?: PromptResult;
        error?: unknown;
    };
    aborted?: unknown;
    done: Promise<void>;
    detachAbort?: () => void;
    interruptWrite?: Promise<void>;
    /** True once agy streamed answer text or a tool call (thinking alone does not count). */
    answered: boolean;
    /** True while this turn carries previously deferred steering blocks not yet committed by a tool-calls pause. */
    hasDeferred: boolean;
    /** Non-system message hashes already submitted to agy for this turn (persisted if interrupted). */
    inputHashes?: string[];
    /** Latest context use agy reported through `usage_update` (tokens). */
    contextUsed?: number;
    /** Unemitted positive `usage_update.used` awaiting the next `tool-calls` step. */
    pendingStepUsed?: number;
    /** Unemitted cumulative `usage_update._meta.antigravity.turnUsage` awaiting the next `tool-calls` step. */
    pendingStepTurnUsage?: AcpUsage;
    /** Cumulative token counts already emitted across `tool-calls` steps in this turn. */
    readonly emittedUsage: Record<UsageField, number>;
    constructor(idPrefix?: string);
    setAbortSignal(signal: AbortSignal | undefined, onAbort: (reason: unknown) => void): void;
}
export interface LiveSessionConfig {
    key: string | undefined;
    fingerprint: string;
    tools: BridgeToolDef[];
    /** Side call: runs the tool-free opencode-side agent without an MCP bridge and rejects all permissions. */
    sideCall?: boolean;
    session: NewSessionParams;
    auth: AgyAuth;
    /** agy session id stored for this OpenCode session; resumed instead of opening a new one when set. */
    resumeId?: string;
    /** agy session id of a parent session to fork via `session/fork` when supported. */
    forkFromId?: string;
}
/** agy process + MCP bridge + agy session for one OpenCode session. */
export declare class LiveSession implements PoolEntry {
    readonly proc: AgyAcpProcess;
    readonly bridge: McpBridge | undefined;
    readonly pending: PendingTools;
    readonly config: LiveSessionConfig;
    private readonly log;
    private readonly onContextLimit?;
    private readonly now;
    agySessionId?: string;
    currentModelId?: string;
    turn?: LiveTurn;
    dead: boolean;
    record?: SessionRecord;
    /** True while the current agy session was resumed from the store (it already holds the history). */
    resumed: boolean;
    /** True while the current agy session was created via `session/fork` (it already holds the parent's history). */
    forked: boolean;
    /** True after resuming a `pendingTurn` record across a restart until the first recovery sync writes a record. */
    needsPendingTurnRecovery: boolean;
    /** True when a newly opened session (not resumed/forked) still needs a full fresh replay despite an older stored record. */
    needsFreshSync: boolean;
    turnSeq: number;
    readonly callOrder: string[];
    private deferredBlocks;
    private readonly toolCalls;
    private readonly deadListeners;
    private lastContextUsed;
    private lastContextAt;
    private constructor();
    static create(deps: AgyAcpDeps, config: LiveSessionConfig): Promise<LiveSession>;
    /** Runs `listener` once the agy process has exited (immediately if it already has). */
    onDead(listener: () => void): void;
    /** Queues steering blocks to send once the active turn finishes. */
    deferBlocks(blocks: AcpContentBlock[]): void;
    /** Returns and clears any deferred steering blocks. */
    takeDeferredBlocks(): AcpContentBlock[];
    /** Closes the current agy session (if any) and clears per-session state, keeping the agy process warm. */
    closeSession(): Promise<void>;
    /** Records the latest positive context size so the next step/turn knows the cacheable prefix. */
    recordContextUsed(used: number | undefined): void;
    /**
     * Consumes the unemitted `usage_update` for a `tool-calls` pause.
     * Prefers exact cumulative `_meta.antigravity.turnUsage` deltas (agy >= 1.5.30) and falls back
     * to the `usage_update.used` heuristic on older agy versions. Subsequent calls in the same
     * parallel batch (no new `usage_update`) emit empty usage.
     */
    takeStepUsage(turn: LiveTurn): LanguageModelV3Usage;
    /**
     * Reconciles `PromptResult.usage` (cumulative across all internal LLM rounds in the turn)
     * against tokens already attributed on intermediate `tool-calls` steps.
     */
    reconcileTurnUsage(turn: LiveTurn, usage?: AcpUsage): LanguageModelV3Usage;
    /** Opens a new agy session (closing the current one, if any). */
    openSession(): Promise<AcpModelInfo[]>;
    /**
     * Reattaches the stored agy session so history and prompt cache survive a process restart.
     * Falls back to a new session when agy cannot resume it (expired, deleted, other machine).
     */
    resumeOrOpen(sessionId: string): Promise<AcpModelInfo[]>;
    /**
     * Forks a persisted agy session into a fresh session UUID that inherits its structured history.
     * Falls back to a new session when agy does not advertise `session/fork` or rejects the fork.
     */
    forkOrOpen(sourceSessionId: string): Promise<AcpModelInfo[]>;
    /** Switches the active model on the live agy session in place when needed. */
    ensureModel(modelId: string): Promise<void>;
    private onPermission;
    private markClaimed;
    private parkBridgeCall;
    private flushParkedBridgeCalls;
    private dropUnparkedBridgeCall;
    startTurn(blocks: AcpContentBlock[], idPrefix?: string): LiveTurn;
    /** Cancels the open turn (if any) and fails every pending bridge call. */
    cancelTurn(): void;
    dispose(): Promise<void>;
}
export {};
