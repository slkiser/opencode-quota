import type { LanguageModelV3CallOptions } from "@ai-sdk/provider";
/** Mirrors MAX_TURN_STATE_SESSIONS; evicted sessions re-hydrate from disk. */
export declare const MAX_PROVENANCE_SESSIONS = 256;
type EmittedStep = {
    /** Tool call ids emitted in the step. */
    toolCallIds: string[];
    /** Whitespace-free text emitted in the step (first 4 KiB). */
    text: string;
    /**
     * Whitespace-free reasoning and text of the same step in emission order
     * (first 4 KiB). OpenCode 1.x replays a previous model's reasoning as text
     * parts after a model switch (`session/message-v2.ts` `differentModel`), and
     * OpenCode 2 does the same for an assistant message that ended in error.
     */
    textWithReasoning: string;
    /** Exact text of a local tool acknowledgment the host may keep or drop. */
    settledToolNotice?: string;
    /** A history import seeded this step with its tool results: no Run waits for them. */
    imported?: true;
};
/** The latest assistant step a history import seeded. */
export type ImportedStep = {
    text: string;
    toolCallIds: readonly string[];
};
/** The latest non-empty step, as fields of the record itself. */
export type TurnProvenance = EmittedStep & {
    conversationId: string;
    /**
     * The latest step has not finished: it is still streaming, or the host
     * stopped it. The host may keep only what it read of it, or drop it.
     */
    unfinished?: boolean;
    /** The step before an unfinished one, which the host's history may still end on. */
    previous?: EmittedStep;
    /** A turn ended and left tool results Cursor received outside this conversation's checkpoint. */
    checkpointIncomplete?: true;
    /**
     * Cursor received tool results in a turn that has not ended, and no checkpoint
     * holds them yet. When that turn's Run is gone, only host history has them.
     */
    unsavedResults?: true;
};
export type ForeignHistoryReason = "foreign-assistant";
/**
 * Mark the start of one host step (one doStream). The previous step stays
 * recorded until this one emits content, because hosts drop empty assistant
 * turns from history.
 */
export declare function beginEmittedStep(sessionKey: string, conversationId: string): void;
/** Record one stream part this provider handed to the host. */
export declare function recordEmittedPart(sessionKey: string, conversationId: string, part: {
    type: string;
    delta?: unknown;
    toolCallId?: unknown;
}): void;
/** The host step's stream finished normally; an empty step leaves the previous one recorded. */
export declare function finishEmittedStep(sessionKey: string, conversationId: string): void;
/** The finished step goes on in the same host step (a progress-only continuation Run). */
export declare function resumeEmittedStep(sessionKey: string, conversationId: string): void;
/**
 * Bind provenance to the conversation a Run was opened on. A reminted
 * conversation can recognize the latest assistant step it actually imported.
 */
export declare function trackTurnProvenance(sessionKey: string, conversationId: string, imported?: ImportedStep): void;
/** Tool results reached Cursor, or a checkpoint now holds every one it received. */
export declare function noteUnsavedResults(sessionKey: string, conversationId: string, unsaved: boolean): void;
/** The turn ended: results still unsaved now stay outside the conversation's checkpoint. */
export declare function endTurnResults(sessionKey: string, conversationId: string): void;
export declare function recordSettledToolNotice(sessionKey: string, conversationId: string, notice: string): boolean;
export declare function getTurnProvenance(sessionKey: string): TurnProvenance | undefined;
export declare function restoreTurnProvenance(sessionKey: string, value: TurnProvenance): void;
export declare function forgetTurnProvenance(sessionKey: string): void;
export declare function resetTurnProvenanceForTests(): void;
export declare function serializeTurnProvenance(value: TurnProvenance): string;
export declare function parseTurnProvenance(raw: string): TurnProvenance | undefined;
/**
 * Decide whether the host history moved past this Cursor conversation.
 * Returns undefined when there is no evidence either way (no record for this
 * conversation, or no assistant turn yet), so unknown state never forces a
 * rebase.
 */
export declare function detectForeignHistory(input: {
    sessionKey: string | undefined;
    conversationId: string;
    prompt: LanguageModelV3CallOptions["prompt"];
}): ForeignHistoryReason | undefined;
export {};
