import type { LanguageModelV3, LanguageModelV3CallOptions, LanguageModelV3GenerateResult, LanguageModelV3StreamPart } from "@ai-sdk/provider";
import { type AgyAcpDeps } from "./live-session";
export type { AgyAcpDeps } from "./live-session";
export { LiveSession, LiveTurn } from "./live-session";
type Part = LanguageModelV3StreamPart;
/**
 * Appended to the agy system prompt of side calls (title, summary, compaction).
 * agy's agent otherwise tends to look up tools instead of answering, and OpenCode
 * rejects a compaction reply that skips its summary template.
 */
export declare const SIDE_CALL_SYSTEM_TEXT: string;
/**
 * Replaces OpenCode's system prompt on compaction side calls. OpenCode sends the
 * primary agent's full system prompt to share prompt-cache prefixes on stateless
 * APIs, which adds no cache hit on throwaway agy sessions and injects conflicting
 * agent instructions.
 */
export declare const COMPACTION_SYSTEM_TEXT: string;
/** Shown when agy ends a turn with thinking only: no answer text and no tool call. */
export declare const EMPTY_REPLY_TEXT = "agy ended the turn without an answer (thinking only, no text or tool call). Retry the request.";
export declare class AgyAcpLanguageModel implements LanguageModelV3 {
    readonly modelId: string;
    private readonly deps;
    readonly specificationVersion: "v3";
    readonly provider = "google-agy-acp";
    readonly supportedUrls: {};
    constructor(modelId: string, deps: AgyAcpDeps);
    doStream(o: LanguageModelV3CallOptions): Promise<{
        stream: ReadableStream<Part>;
    }>;
    doGenerate(o: LanguageModelV3CallOptions): Promise<LanguageModelV3GenerateResult>;
    private sessionParams;
    private resolveSessionCwd;
    private ensureModelBounded;
    private run;
    private runSession;
    private runLocked;
    private runSideCall;
    private runSideCallLocked;
    private resolveToolResults;
    /** Drains the open turn (if any), then sends the next prompt when there is something to send. */
    private step;
    /**
     * Streams one turn until it settles, pauses for OpenCode (`tool-calls` / `detached`),
     * or ends with an error/abort.
     */
    private drive;
    private consume;
    private onAbort;
    private writeRecord;
    private markInterrupted;
    private save;
}
