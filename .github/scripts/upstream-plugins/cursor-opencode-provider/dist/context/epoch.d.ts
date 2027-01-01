export declare const MAX_CONTEXT_EPOCHS = 256;
export type ContextSourceSnapshot = {
    hostSystemHash: string;
    guidanceHash: string;
    hostAgent: string;
    workspaceRoot: string;
};
export type ContextEpoch = {
    conversationId: string;
    /** Exact system text at epoch start. Empty if a legacy checkpoint has no persisted rule. */
    baselineSystemPrompt: string;
    baselineHash: string;
    /** True when restart hydrated past a checkpoint without the last source snapshot. */
    recovered: boolean;
    /** Set by a history-import Run; the first ordinary Run replaces the baseline. */
    provisional?: boolean;
    /**
     * Source observation at freeze (or empty components after recovery). Mid-turn
     * admits advance `snapshot`; an in-place summary drops Cursor's copy of those
     * updates, so `reopenContextAdmissionAfterSummary` restores this.
     */
    baselineSnapshot: ContextSourceSnapshot;
    snapshot: ContextSourceSnapshot;
};
export type AdmitContextEpochInput = {
    conversationId: string;
    /** True when this Run carries conversation_state (no systemPrompt on the wire). */
    hasCheckpoint: boolean;
    hostSystem?: string;
    guidance?: string;
    hostAgent?: string;
    workspaceRoot: string;
    /**
     * One-shot reminders already wrapped (mode / kickoff). Always chronological —
     * never folded into the frozen baseline.
     */
    oneShotReminders?: readonly string[];
    /** Original system rule restored with RequestContext after a restart. */
    recoveredBaseline?: string;
    /**
     * This Run's sources are not the conversation's own (a compaction's
     * history-import Run carries the compaction agent's prompt): freeze them only
     * until the first ordinary Run admits its own.
     */
    provisional?: boolean;
};
export type AdmitContextEpochResult = {
    action: "initialize" | "unchanged" | "updated" | "recovered";
    /** Wire systemPrompt for seed Runs only — always the frozen baseline once set. */
    seedSystemPrompt?: string;
    /** Combined Mid-Conversation System Message (append after user text). */
    midConversationMessage?: string;
    epoch: ContextEpoch;
};
/** Test / live A/B: omit the restart recovery reminder on the next admits. */
export declare function setOmitRecoveryReminderForAbForTests(omit: boolean): void;
/**
 * Admit System Context at a Safe Provider-Turn Boundary.
 *
 * - First seed: freeze baseline, return it as seedSystemPrompt; one-shots → mid.
 * - Checkpoint turn: never returns seedSystemPrompt; source diffs + one-shots → mid.
 * - Reseed same epoch: return frozen baseline bytes (not live host text).
 * - Recovered: restore the persisted rule and reassert live context once on the
 *   user turn. A legacy checkpoint without a rule has no original bytes.
 */
export declare function admitContextEpoch(input: AdmitContextEpochInput): AdmitContextEpochResult;
/** Preview changed host instructions without admitting them on the session's behalf. */
export declare function previewHostUpdates(input: Pick<AdmitContextEpochInput, "conversationId" | "hostSystem" | "hostAgent" | "workspaceRoot">): string[];
export declare function getContextEpoch(conversationId: string): ContextEpoch | undefined;
/**
 * An in-place `summarize_action` replaces the checkpoint that held chronological
 * context updates. Reset the admitted source observation to the frozen baseline
 * so the next turn re-sends only what still differs from that baseline. No-op
 * when nothing beyond the freeze was admitted, or the epoch is still provisional.
 */
export declare function reopenContextAdmissionAfterSummary(conversationId: string): void;
/** Whether `conversationId`'s baseline is still a history import's, to be replaced. */
export declare function isProvisionalContextEpoch(conversationId: string): boolean;
/** A snapshot restored a provisional baseline: the next ordinary Run replaces it. */
export declare function markProvisionalContextEpoch(conversationId: string): void;
/** Drop epoch state (compaction remint / binding clear). */
export declare function clearContextEpoch(conversationId: string): void;
/**
 * Compaction remints conversation_id. RequestContext workspace base transfers;
 * System Context baseline does not — the destination starts a fresh epoch.
 */
export declare function endContextEpoch(previousConversationId: string, nextConversationId?: string): void;
export declare function resetContextEpochsForTests(): void;
/** Append a mid-conversation message after user text (V2: user precedes update). */
export declare function appendMidConversationMessage(userText: string, midConversationMessage: string | undefined): string;
