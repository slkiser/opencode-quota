/**
 * Cursor's own conversation summarization: one `summarize_action` Run, as
 * Cursor CLI's `/summarize` sends it. The action is empty; Cursor's harness
 * picks what to summarize from the checkpoint the Run carries, caps its
 * summarizer input itself, and answers with `summary_started`, `summary`
 * (the text), `summary_completed`, a checkpoint holding the summary and its
 * archives, and `turn_ended`.
 *
 * Verified live 2026-11-28 (private run report, issue 203): Cursor asks for the
 * request context with a `request_context_args` exec, the summary text arrives
 * in `SummaryUpdate`, and `turn_ended` carries no usage counters.
 *
 * This module pumps that Run only. The caller opens the stream (so opening
 * keeps the provider's cancellation and gzip handling) and decides where the
 * resulting checkpoint goes.
 */
import type { BidiStream } from "./transport/connect.js";
import { CursorProviderError } from "./errors.js";
export type SummarizeRunInput = {
    /** The conversation id the Run names. */
    conversationId: string;
    /** Blob store the Run reads and writes: the conversation whose blobs Cursor stores and reads. */
    blobs: {
        conversationId: string;
    };
    /** Answer to Cursor's `request_context_args` exec: the conversation's frozen RequestContext. */
    requestContext: Record<string, unknown>;
    /** Every checkpoint the Run streams, in order. */
    onCheckpoint?: (bytes: Uint8Array) => void;
    heartbeatMs: number;
    signal?: AbortSignal;
    /**
     * After a Stop, how long Cursor may take to end the Run before its stream is
     * closed (default 3 s, a turn Stop's `HOST_INTERRUPT_GRACE_MS`).
     */
    cancelGraceMs?: number;
    /**
     * `summary` (default): a `summarize_action` Run, which must yield summary
     * text. `turn`: a user turn whose only purpose is its checkpoint (the import
     * turn before a summary of history Cursor did not hold); its reply is ignored.
     */
    expect?: "summary" | "turn";
};
export type SummarizeRunResult = {
    summary: string;
    /** Where the summary text came from: `SummaryUpdate`, or the checkpoint's summary blob. */
    source: "update" | "checkpoint";
    checkpoint?: Uint8Array;
    /** Raw `turn_ended` (empty on summarize Runs seen so far). */
    turnEnded?: Record<string, unknown>;
};
export type SummarizeRunDeps = {
    /** Decodes a Connect end-stream payload into the provider's error. */
    endStreamError: (payload: string) => CursorProviderError;
};
/** A summarize Run that ended without a usable summary. Final: the compaction fails. */
export declare class CursorSummarizeError extends CursorProviderError {
    constructor(message: string, options?: {
        cause?: unknown;
    });
}
/**
 * A summarize Run that finished without a summary the conversation can resume
 * from: Cursor reported the summary `failed`, or the text is empty or
 * degenerate. The caller asks once more, then fails the compaction.
 */
export declare class CursorUnusableSummaryError extends CursorSummarizeError {
    constructor(message: string, options?: {
        cause?: unknown;
    });
}
/**
 * Shortest summary text accepted once model marker tokens are removed. Cursor
 * writes its summaries to a sectioned template: 74 of 75 live summaries in
 * issue #208 were 3,783 to 9,491 characters, even for a three-message
 * conversation; the other was `[toxicity=0]<bos>`.
 */
export declare const MIN_SUMMARY_CHARS = 100;
/** True for summary text that is model marker tokens, or too short to carry a conversation. */
export declare function isDegenerateSummary(text: string): boolean;
/** Test hook: lets fixtures use short placeholder summaries. Omit the argument to restore the floor. */
export declare function setMinSummaryCharsForTests(chars?: number): void;
/**
 * Summary text from a checkpoint's `summary` blob (#6 → ConversationSummary):
 * `undefined` when the checkpoint holds no summary we can read, otherwise the
 * stored text, which may be blank.
 */
export declare function checkpointSummaryText(checkpoint: Uint8Array | undefined, blob: (id: Uint8Array) => Uint8Array | undefined): string | undefined;
/**
 * Pump one already-opened `summarize_action` Run to `turn_ended`. Any exec other
 * than the request-context probe is unexpected here: the Run is cancelled and
 * the summary fails rather than answering a tool call no host asked for.
 */
export declare function pumpSummarizeRun(stream: BidiStream, input: SummarizeRunInput, deps: SummarizeRunDeps): Promise<SummarizeRunResult>;
