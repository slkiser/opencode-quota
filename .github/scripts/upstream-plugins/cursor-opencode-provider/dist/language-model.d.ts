import { type RetryBudget } from "./retry-budget.js";
import type { LanguageModelV3, LanguageModelV3CallOptions, LanguageModelV3StreamPart } from "@ai-sdk/provider";
import type { CreateCursorOptions, CursorRetryOptions } from "./index.js";
import { type ToolRefusal } from "./opencode2/tool-results.js";
import { type OpencodeToolDef } from "./protocol/tools.js";
import { cursorContextUsageMetadata, type CursorContextUsageSource, type CursorConversationTokenDetails } from "./protocol/token-details.js";
import { type ConversationBlobGraphStats } from "./protocol/blob-store.js";
import { type CursorSession } from "./session.js";
import { CursorProviderError } from "./errors.js";
import type { SeedHistoryMessage } from "./protocol/request.js";
import { type CursorImageInput } from "./image-input.js";
import { type HostNoteBatch } from "./protocol/host-notes.js";
/** The newest notes kept per checkpoint: a long session must not refill its next context with old ones. */
export declare const MAX_CHECKPOINT_HOST_NOTE_CHARS: number;
type PromptIdentity = {
    hostAgent?: string;
    systemPromptHash?: string;
};
export declare const MAX_TURN_STATE_SESSIONS = 256;
/**
 * Cursor CLI's conversation **export / transfer-to-cloud** path treats state
 * above 100 MiB as large (`conversation-export.ts` default `104857600`). That
 * budget must not remint a sticky conversation on resume — CLI soft-reuses.
 */
export declare const MAX_CHECKPOINT_BLOB_GRAPH_BYTES: number;
/** @deprecated Never remints; kept for call-site/tests. Always false. */
export declare function checkpointBlobGraphRequiresRebase(_stats: ConversationBlobGraphStats, _maxBytes?: number): boolean;
/** Warn-only concern for incomplete / oversized checkpoint graphs (no remint). */
export declare function checkpointBlobGraphConcern(stats: ConversationBlobGraphStats, maxBytes?: number): "incomplete-checkpoint-graph" | "oversized-checkpoint-graph" | undefined;
/**
 * True when the raw frame holds exactly one control message: a KV request, a
 * checkpoint update, an exact exec abort, or an interaction update that is only
 * a heartbeat. Extra fields inside a KV request are tolerated (Cursor has sent
 * them live); extra top-level fields and unknown exec-control shapes are not.
 */
export declare function isSoleControlFrame(payload: Uint8Array): boolean;
export type CursorRetryPolicy = {
    maxAttempts?: number;
    baseDelayMs: number;
    maxDelayMs: number;
};
export declare function resolveRetryPolicy(options: CursorRetryOptions | undefined): CursorRetryPolicy;
export declare function connectFrameError(payload: string): CursorProviderError;
/** Restore the epoch catalog for the next nonempty host turn. */
export declare function restoreTurnToolCatalog(sessionKey: string, tools: OpencodeToolDef[]): void;
/** Record the authoritative host todo list for an OpenCode session. */
export declare function rememberMirroredTodos(sessionKey: string | undefined, todos: ReadonlyArray<Record<string, unknown>>): void;
/** Copy of the last known host todo list for an OpenCode session, if any. */
export declare function snapshotMirroredTodosBySession(sessionKey: string | undefined): Array<Record<string, unknown>> | undefined;
/**
 * Prompt identity is diagnostics / persistence only and never drives remint.
 * Kept as a named helper so call sites / tests that still mention identity
 * churn have a single no-op definition.
 */
export declare function promptIdentityWouldRemint(_previous: PromptIdentity, _current: PromptIdentity): boolean;
/** Test helper: the release `startSession` performs, then the host-note stores. */
export declare function releaseHostNoteInjectionsForTests(sessionKey: string): {
    inFlight: string[][];
    undelivered: string[];
};
type V3Part = LanguageModelV3StreamPart;
export declare function createCursorLanguageModel(modelId: string, providerId: string, options: CreateCursorOptions): LanguageModelV3;
/** The user text of a history-import turn; its reply is discarded. */
export declare const HISTORY_IMPORT_ACK = "The earlier turns above are this session's conversation so far, imported from OpenCode. Reply only: OK";
export type CompactionMode = "live" | "import";
/**
 * The cancel result for an exec still pending when a compaction ends its turn
 * without a result for it. The host may have run the tool, so it is no claim
 * either way.
 */
export declare const COMPACTION_PENDING_CANCEL_REASON: string;
/**
 * The user text of the first Run after a compaction when the host's request
 * carries only its copy of the summary (OpenCode 2 mid-turn): the turn goes on.
 */
export declare const COMPACTION_CONTINUE_TEXT = "Continue the task from the conversation summary. Do not repeat completed work.";
export declare function setSummarizeReadIdleMsForTests(ms: number | undefined): void;
/**
 * Summarize the session's Cursor conversation for a host compaction. `history`
 * is the host transcript to import when Cursor does not hold it (Decision B).
 */
export declare function summarizeForHostCompaction(input: {
    modelId: string;
    options: CreateCursorOptions;
    callOptions: LanguageModelV3CallOptions;
    history: LanguageModelV3CallOptions["prompt"];
    /** The host replays the summary as an assistant message (OpenCode 1.x). */
    recordStep: boolean;
    retryPolicy: CursorRetryPolicy;
    requestedAt: number;
}): Promise<{
    summary: string;
    mode: CompactionMode;
    conversationId: string;
}>;
/**
 * The host history a compaction call carries, for the import (Decision B),
 * without the host's own summary instructions. OpenCode 1.x sends one user
 * message: its serialized transcript inside `<conversation>` (upstream 1.19.6
 * `buildPrompt`), an optional `<prior-summary>`, then its template; the
 * transcript is split at each `[User]:` entry so it fills the 5 prepended
 * turns. A host that sends the conversation as messages gets them all but its
 * final user message (the summary request). Any other single message (a
 * plugin's custom `experimental.session.compacting` prompt) imports whole.
 */
export declare function compactionCallHistory(prompt: LanguageModelV3CallOptions["prompt"]): LanguageModelV3CallOptions["prompt"];
export declare function pumpWithRecovery(input: {
    initialSession: CursorSession;
    /** Omitted for the compaction history import, whose reply is discarded. */
    controller?: ReadableStreamDefaultController<V3Part>;
    abortSignal?: AbortSignal;
    retryPolicy?: CursorRetryPolicy;
    retryBudget?: RetryBudget;
    /** Proven completed host results can seed history without replaying their calls. */
    canRebaseFromHistory?: (session: CursorSession) => boolean;
    recover: (recovery: CursorRunRecovery) => Promise<CursorSession>;
    onSession?: (session: CursorSession) => void;
    maxRecoveries?: number;
    /**
     * Called after Cursor rejects the token (401 / unauthenticated) before the
     * attempt did anything; true when the reopened Run gets a force-renewed one
     * (`CallCredential.renewRejected`). This retry does not count against the
     * transient-failure budget.
     */
    renewRejectedCredential?: () => boolean;
}): Promise<CursorSession>;
export type CursorRunRecovery = {
    kind: "rebase";
    reason?: "checkpoint-unusable" | "unfinished-prior-run" | "completed-tool-results";
} | {
    kind: "resume";
    conversationId: string;
    checkpoint: Uint8Array;
    videoTurn?: CursorSession["videoTurn"];
};
/** Start (or replace) the per-session heartbeat. In-flight writes from a prior attach are ignored. */
export declare function attachSessionHeartbeat(session: CursorSession): void;
export declare function findContinuationSession(toolResults: Array<{
    sessionId: string;
    execId: number;
}>): CursorSession | undefined;
/**
 * True when `incoming` is a non-empty proper subset of `parent` by tool name.
 * Used to spot in-session helpers that reuse the parent OpenCode session id
 * with a reduced catalog (e.g. stripping `task` / `question` / `plan_exit`).
 */
export declare function isProperCatalogSubset(incoming: ReadonlyArray<{
    name?: string;
}>, parent: ReadonlyArray<{
    name?: string;
}>): boolean;
/**
 * An open parent Run for this OpenCode session whose catalog strictly contains
 * the incoming tools is treated as an in-session helper unless the request
 * carries a result for that parent's pending call. A result can precede a new
 * user message or agent-change reminder and still needs to reach the parent.
 * Helper calls must not cancel/supersede the parent.
 */
export declare function shouldIsolateInSessionHelper(openCodeSessionId: string | undefined, incomingTools: ReadonlyArray<{
    name?: string;
}>, historicalResults?: ExtractedToolResult[]): boolean;
/** How long a fresh-turn drain may wait for Cursor `turn_ended` after bridged settle. */
export declare const FRESH_TURN_DRAIN_TIMEOUT_MS = 8000;
/**
 * Error text written onto Cursor execs that the host abandoned by starting a
 * new user turn before returning the tool result. Completing the held Run with
 * this cancel (then draining to `turn_ended`) keeps the same conversation
 * prefix instead of `superseded-by-new-run` mid-exec.
 */
export declare const FRESH_TURN_PENDING_CANCEL_REASON = "Host started a new user turn before this tool result was delivered";
/**
 * Before opening a new user-turn Run, settle the held Run's pending results
 * and drain its terminal checkpoint. The unseen follow-up to results settled
 * here can finish through Cursor's cancellation contract; an unacknowledged
 * turn must rebase.
 */
export declare function preparePriorSessionForFreshTurn(openCodeSessionId: string | undefined, opts?: {
    timeoutMs?: number;
    /** Tool results already in this prompt; deliver any that match held pendings before cancel. */
    toolResults?: ExtractedToolResult[];
    /** The result text for pendings without one (default: a new user turn started). */
    cancelReason?: string;
    hostAgent?: string;
    sessionEditsDenied?: boolean;
    sessionPermissionsUnavailable?: boolean;
}): Promise<"drained" | "settled-only" | "busy" | "none">;
/**
 * Write error/reject results for every still-open non-bridged pending on the
 * held Run so Cursor can finish the agent turn instead of being superseded.
 *
 * @returns number of pendings successfully cancelled
 */
export declare function cancelPendingExecsForFreshTurn(session: CursorSession, reason?: string): Promise<number>;
/**
 * While the host runs a step's tools nothing pumps the Run, but Cursor keeps
 * writing: right after a step it sends `tool_requests_listed` or a checkpoint,
 * then KV blob writes, and it may abort an exec. Cursor CLI's single reader
 * handles KV and exec control on their own channels at once; an unanswered KV
 * write left Cursor waiting until the tool finished (seen live). Answer KV,
 * apply an abort for an exec still waiting on the host, and skip heartbeats;
 * queue every other frame in `heldFrames`, in arrival order, for the next pump.
 * An abort whose exec request is still queued stays queued behind it.
 *
 * The reader peeks the shared `pendingFrameRead`: a pump that starts meanwhile
 * awaits the same read, and the reader leaves that frame to it.
 */
export declare function readHeldRun(session: CursorSession): void;
/** How long a Run must wait on host tools before its state is saved for a restart. */
export declare const HELD_RUN_SAVE_DELAY_MS = 1000;
/** How long a cancelled Run may take to end by itself before its stream is closed. */
export declare const HOST_INTERRUPT_GRACE_MS = 3000;
/**
 * The host stopped the turn. OpenCode 2 never aborts `doStream` for that, so
 * the Run would keep generating, and a held one would wait on results that
 * never come. Cancel it as Cursor CLI's Stop does: forget what the host owed,
 * send `cancel_action`, give Cursor a moment to end the Run, then close it.
 * A Run that ends without `turn_ended` is saved with the last checkpoint
 * Cursor sent, so the next turn resumes it and recognizes the stopped step.
 */
export declare function cancelRunForHostInterrupt(session: CursorSession, reason: string, opts?: {
    graceMs?: number;
}): Promise<void>;
/**
 * Test helper: wait for host-interrupt cancels and in-progress Run saves, which
 * write after the call that started them returned. Close the Runs first, so a
 * held Run's save timer finds them closed instead of starting another save.
 */
export declare function settleRunSavesForTests(): Promise<void>;
export declare function cancelIfHostStoppedSince(session: CursorSession): void;
/**
 * Read remaining frames on an idle held-open Run until `turn_ended`, a
 * response-requiring request we cannot answer without the host, or timeout.
 * Used only to settle a Run the host left (a fresh turn, a host interrupt) —
 * not a general pump substitute. `cancelReason` sends `cancel_action` first;
 * `cancelled`: the caller already sent it. Either way nothing the Run still
 * sends (display updates, an exec already in flight) needs the host, and
 * Cursor's closing frames (the final checkpoint) are worth reading.
 */
export declare function drainSessionUntilTurnEnded(session: CursorSession, opts?: {
    timeoutMs?: number;
    cancelReason?: string;
    cancelled?: boolean;
}): Promise<"turn-ended" | "cancelled" | "busy" | "timeout" | "interrupted" | "skipped">;
export declare function deliverContinuationResults(session: CursorSession, trailingToolResults: ExtractedToolResult[], delivery?: {
    hostAgent?: string;
    sessionEditsDenied?: boolean;
    sessionPermissionsUnavailable?: boolean;
}): Promise<CursorSession | undefined>;
/** Notes the saved checkpoint holds, older than the deferred ones. */
export declare function restoreCheckpointHostNotes(sessionKey: string, persisted: string | undefined, deferred: string | undefined): void;
/** Notes the restart snapshot kept for this session's next user turn. */
export declare function restorePersistedHostNotes(sessionKey: string, persisted: string | undefined): void;
/**
 * Host notes a new Run's user turn carries, as `<system_reminder>` blocks:
 * notes no earlier Run delivered, then notes OpenCode placed before this user
 * message (they exist only in host history, which a checkpointed Run does not
 * resend). Call `sent()` with the Run once its request is written: the Run then
 * owns the carried notes until its checkpoint holds them.
 */
export declare function prepareUserTurnHostNotes(input: {
    sessionKey?: string;
    prompt: LanguageModelV3CallOptions["prompt"];
    startedWithCheckpoint: boolean;
    isCompaction: boolean;
    ephemeralRun: boolean;
    resuming: boolean;
    /** The history actually seeded by a Run without a checkpoint. */
    seedHistory?: readonly SeedHistoryMessage[];
    /** Notes trailing the interrupted tool step in a history rebuild. */
    seededStepNotes?: readonly string[];
    /** Messages carried as the live action, rather than replayed in seed history. */
    liveTurnStart?: number;
}): {
    reminders: string[];
    carriedNotes: HostNoteBatch[];
    sent: (run: CursorSession) => void;
};
/**
 * The same host history boundary must scope both answered copies and already-promoted receipts.
 * OpenCode 2 lowers one message differently for a model request and for its compaction hook (tool
 * outputs, part metadata), so only its role, text and tool call ids identify it.
 */
export declare function steerHostTurn(prompt: LanguageModelV3CallOptions["prompt"], start: number): string;
/**
 * Read the held-open stream, emitting stream parts, until the turn boundary:
 *  - tool call(s) for one Cursor generation → emit each tool-call as it
 *    arrives; finish "tool-calls" once Cursor's listed count (field 27) is
 *    met (or immediately when the process has never seen field 27); KEEP the
 *    session open for results on the next doStream call;
 *  - turn_ended → finish "stop" and close the session;
 *  - transport EOF before turn_ended → throw for one fresh-Run recovery
 *    (after host tools were already emitted, finish "tool-calls" instead and
 *    let the continuation rebase).
 */
export declare function pump(session: CursorSession, controller: ReadableStreamDefaultController<V3Part> | undefined, ids: {
    textId: string;
    reasoningId: string;
}, abortSignal?: AbortSignal, answer?: {
    text: string;
}): Promise<void>;
type ToolResultContent = {
    toolCallId: string;
    toolName: string;
    output: string;
    error?: string;
    refusal?: ToolRefusal;
    interrupted?: boolean;
    /** Host media parts of this result (own content, or the trailing media message). */
    media?: unknown[];
    /** `media` decoded for the exec result, with content hashes in the same order. */
    images?: CursorImageInput[];
    imageHashes?: string[];
    /** Raw host note bodies that trailed the step (attached after typed result build). */
    notes?: string[];
    /** Notices about this result its typed shape cannot carry (hook context on this result). */
    notices?: string[];
};
type ExtractedToolResult = ToolResultContent & {
    sessionId: string;
    execId: number;
};
/**
 * Host notes between the previous reply and the closing user message, e.g. an
 * OpenCode 2 `<system-update>` after MCP servers reconnect. The host's leading
 * system prompt is never one of them. Empty unless the prompt ends with a
 * user message that is not itself a note.
 */
export declare function hostNotesBeforeUserTurn(prompt: LanguageModelV3CallOptions["prompt"]): string[];
export declare function extractTrailingToolResults(prompt: LanguageModelV3CallOptions["prompt"]): ExtractedToolResult[];
/** Decode only image-bearing pending execs, under one continuation-wide budget. */
export declare function decodeTrailingToolImages(session: CursorSession, results: ExtractedToolResult[], signal?: AbortSignal, maxBytes?: number): Promise<ExtractedToolResult[]>;
/** Debug summary of the last prompt messages: roles, part kinds, short text previews. */
export declare function describePromptTail(prompt: LanguageModelV3CallOptions["prompt"], count?: number): string;
/** Detect a host-owned canonical plan review, excluding Cursor exec replies. */
export declare function hasApprovedUncorrelatedPlanStageResult(prompt: LanguageModelV3CallOptions["prompt"]): boolean;
/**
 * Keep the workspace root on a checkpointed turn's live user message too, and
 * require absolute `path` arguments when that is the host's file-tool dialect.
 */
export declare function groundCheckpointTurnText(userText: string, checkpoint: boolean, workspaceRoot: string, tools: readonly {
    name?: string;
    inputSchema?: unknown;
}[]): string;
/**
 * Cursor's native UI interactions cannot be surfaced through the AI SDK.
 * Redirect only to OpenCode tools that are genuinely advertised this turn;
 * compaction keeps its dedicated summary prompt unchanged.
 */
export declare function buildOpenCodeInteractionGuidance(advertised: OpencodeToolDef[], isCompaction: boolean, workspaceRoot: string, options?: {
    knownMcpServers?: Iterable<string>;
    allowTools?: boolean;
    currentToolNames?: ReadonlySet<string>;
}): string | undefined;
/** Rough char→token estimate for mid-turn usage before TurnEnded arrives. */
export declare function estimateTokens(chars: number): number;
/** Preserve exact request-local Cursor counters as diagnostics. */
export declare function cursorTurnEndedProviderMetadata(te: Record<string, unknown>, tokenDetails?: CursorConversationTokenDetails, contextSource?: CursorContextUsageSource): {
    cursor: {
        usageVersion: number;
        inputTokensRaw: number;
        outputTokensRaw: number;
        cacheReadRaw: number;
        cacheWriteRaw: number;
        reasoningTokensRaw: number;
        context?: ReturnType<typeof cursorContextUsageMetadata>;
    };
};
/** Partial assistant output may grow on a host retry; it is not a new user turn. */
export declare function retryTurnKey(prompt: LanguageModelV3CallOptions["prompt"]): string;
/** All user messages after the last assistant/tool boundary form one live user turn. */
export declare function liveUserTurn(prompt: LanguageModelV3CallOptions["prompt"], opts?: {
    omit?: (text: string) => boolean;
}): {
    start: number;
    text: string;
} | undefined;
type MissingCompactionTurnRequest = {
    index: number;
    position: "after" | "before";
    text: string;
};
/**
 * Prior prompt turns for a seed ConversationStateStructure. Tool results must
 * never be replayed as assistant-authored prose: that teaches the model to
 * counterfeit `Tool result (...)` text instead of emitting a real tool call.
 * A Run that seeds an ordinary turn omits old results; a rebuild or a
 * compaction retains all of them as explicit OpenCode-host observations.
 */
export declare function extractPromptHistory(prompt: LanguageModelV3CallOptions["prompt"], options?: {
    preserveTrailingUser?: boolean;
    toolResults?: "omit" | "all";
    liveTurnStart?: number;
    /** Receives the seed message each user, assistant and tool message went into, by prompt index. */
    seeds?: Map<number, SeedHistoryMessage>;
    /** Compaction-held request missing from host history during a mid-turn rebuild. */
    missingTurnRequest?: MissingCompactionTurnRequest;
}): SeedHistoryMessage[];
/** The seed budget of a route with a measured silent cutoff, or undefined (no check, like Cursor CLI). */
export declare function measuredContextBudget(cursorModelId: string): number | undefined;
/**
 * Cursor CLI sends history without a size check and Cursor's harness
 * summarizes what does not fit. A route measured to drop older input silently
 * instead (`src/effective-context-data.ts`) would lose the oldest turns
 * without notice, so a seed over its budget fails before opening a Run with
 * the error hosts classify as context overflow (HTTP 413 + "prompt is too
 * long"), and the host compacts. Other models are not checked.
 */
export declare function assertMeasuredContextFits(input: {
    cursorModelId: string;
    history: readonly SeedHistoryMessage[];
    systemPrompt: string | undefined;
    userText: string;
}): void;
/**
 * The history-import turn of a compaction cannot refuse on size: compaction is
 * what has to shrink. On a route with a measured cutoff it keeps the newest
 * messages that fit and says, like Cursor's summarizer, how many it left out,
 * so the loss is explicit instead of silent.
 */
export declare function trimHistoryToMeasuredContext(cursorModelId: string, history: readonly SeedHistoryMessage[], extraChars: number): SeedHistoryMessage[];
/** OpenCode session id header, if present. */
export declare function opencodeSessionKey(callOptions: LanguageModelV3CallOptions): string | undefined;
/**
 * Map OpenCode's session id header to the active Cursor conversation_id.
 * Compaction resets remint via bindConversationId; otherwise the binding is
 * sticky for the OpenCode session. Falls back to a random UUID with no header.
 */
export declare function resolveConversationId(callOptions: LanguageModelV3CallOptions): string;
export { sessionIdToUuid } from "./protocol/conversation-bind.js";
/**
 * Grow the held Run's advertised + permitted catalog from this `doStream`
 * call. Continuation skips `startSession`, so without this, exec #36 and
 * permission keep the freeze from Run open. MCP server ids stay those of the
 * Run's one merged-config load (`startSession`); a tool that connects later
 * still gets its identity from that set.
 */
export declare function refreshHeldSessionToolCatalog(session: CursorSession, callOptions: LanguageModelV3CallOptions): Promise<void>;
/** Exported for tests. */
export declare function extractTools(callOptions: LanguageModelV3CallOptions): OpencodeToolDef[];
/** Exported for tests — AI SDK V3 span ends that must precede finish / tool-call. */
export declare function spanEndParts(opts: {
    textStarted: boolean;
    reasoningStarted: boolean;
    textId: string;
    reasoningId: string;
}): Array<{
    type: "text-end" | "reasoning-end";
    id: string;
}>;
export declare function computeAllowTools(toolCount: number, toolChoice: LanguageModelV3CallOptions["toolChoice"] | undefined): boolean;
/**
 * OpenCode title/summary take the first non-empty line of the answer. After a
 * lifecycle refuse, Cursor often narrates that tools are unavailable — drop
 * that so it does not become the session title.
 */
export declare function shouldDropLifecycleToollessText(text: string, refusedExec: boolean): boolean;
export declare function resolveTurnToolState(input: {
    sessionKey?: string;
    incomingTools: OpencodeToolDef[];
    toolChoice?: LanguageModelV3CallOptions["toolChoice"];
    isCompaction: boolean;
    /** Read-only `session.generate` calls keep frozen advertisement without mutating the catalog or allowing exec. */
    readOnly?: boolean;
    abortSignal?: AbortSignal;
}): Promise<{
    advertisedTools: OpencodeToolDef[];
    allowTools: boolean;
}>;
export declare function resolveTurnConversationReset(input: {
    sessionKey?: string;
    /** The provider's history-import turn always starts a fresh conversation. */
    historyImport?: boolean;
    historyRewrite?: boolean;
    /** @deprecated Ignored — prompt identity never remints. Kept for call-site compat. */
    promptIdentity?: PromptIdentity;
}): {
    reset: boolean;
    reason?: "history-import" | "post-compaction-rebase" | "history-rewrite";
};
export declare function resetTurnStateForTests(): void;
