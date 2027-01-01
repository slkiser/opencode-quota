export type LostRequest = {
    conversationId: string;
    checkpointKey: string;
    /** Everything Cursor has not checkpointed, as the last attempt sent it. */
    text: string;
    /** That attempt's own live text, before anything was prepended. */
    latest: string;
    /** No Run has checkpointed it yet: the host compacted first, and this turn must send it. */
    unsent?: true;
    /** Cursor checkpointed this compaction-held request, and the turn has not ended yet. */
    activeTurn?: true;
};
export declare function checkpointKey(bytes: Uint8Array | undefined): string;
/**
 * Prepend a user message whose Run never received a newer checkpoint.
 * A history rebuild already contains an ordinary lost request, so that path
 * drops it. An `unsent` request held back by compaction is missing from host
 * history even on a rebase, so it stays `unsent` (rebound to the current
 * conversation/checkpoint) until Cursor stores a newer checkpoint (`noteCheckpoint`).
 * A retry is the previous attempt's live text again: it sends what that
 * attempt sent. A host that sends the same note before every attempt must not
 * pile it up. Any other text is a new request and is appended, even when it
 * repeats an older one (red, blue, then red again).
 */
export declare function carryLostRequest(input: {
    sessionKey: string;
    conversationId: string;
    checkpoint: Uint8Array | undefined;
    text: string;
    rebuildFromHistory: boolean;
}): string;
/** `text` is what this turn sends; `latest` is its own live text (defaults to `text`). */
export declare function rememberLostRequest(input: {
    sessionKey: string;
    conversationId: string;
    checkpoint: Uint8Array | undefined;
    text: string;
    latest?: string;
    unsent?: boolean;
}): void;
/**
 * A checkpoint other than the one this turn was sent on means Cursor kept the
 * turn. Ordinary lost requests are dropped; a compaction-held request moves
 * from `unsent` to `activeTurn` until the turn ends so a mid-turn rebuild
 * still knows the task that started it.
 */
export declare function noteCheckpoint(sessionKey: string | undefined, bytes: Uint8Array): void;
/** Keep a compaction-held request attached across a conversation rebase reset. */
export declare function rebindCompactionTurnRequest(sessionKey: string | undefined, conversationId: string, checkpoint: Uint8Array | undefined): void;
/** End tracking of a compaction-held request once its turn finishes. */
export declare function clearActiveTurnRequest(sessionKey: string | undefined): void;
export declare function hasCompactionTurnRequest(sessionKey: string | undefined): boolean;
export declare function peekLostRequest(sessionKey: string): Readonly<LostRequest> | undefined;
export declare function hasLostRequest(sessionKey: string | undefined): boolean;
export declare function dropLostRequest(sessionKey: string | undefined): void;
export declare function serializeLostRequest(sessionKey: string | undefined): string | undefined;
export declare function restoreLostRequest(sessionKey: string, raw: string | undefined): void;
export declare function resetLostRequestsForTests(): void;
