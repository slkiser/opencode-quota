/**
 * Completion notices for Cursor-managed background shells (#150).
 *
 * Classic 1.x: watches `terminals/<id>.txt` records (not PIDs), batches ready
 * completions as `<background-result>` host notes, and deduplicates against
 * AwaitShell / footer reads / Stop. Persistence is snapshot field 24.
 *
 * OpenCode 2.x native jobs: the host already emits `<background-result>`; this
 * module only tracks those shell ids so {@link filterHostBackgroundResultNotes}
 * can enforce one-report / AwaitShell-final / Stop suppressions. No file poller.
 */
import { type NativeShellView } from "./shell-native.js";
export type ShellCompletionState = "completed" | "cancelled" | "error";
export type ShellCompletionDetails = {
    state: ShellCompletionState;
    exitCode?: string;
    elapsedMs?: string;
    endedAt?: string;
    outputTail: string;
};
export type ShellCompletionWatch = {
    sessionKey: string;
    shellId: number;
    command: string;
    recordPath: string;
    /** Host shell id string when it differs from the Cursor numeric id (e.g. `shl_13`). */
    hostShellId?: string;
    /** watching → ready (footer seen) → held (AwaitShell) → reported */
    phase: "watching" | "ready" | "held" | "reported";
    completion?: ShellCompletionDetails;
    /** Native OpenCode 2.x job: host owns the notice; we only filter. */
    nativeHost?: boolean;
    view?: NativeShellView;
    pendingNote?: string;
    classicCacheDir?: string;
    /** Reported without a notice: the model saw the end itself, Stop dropped it, or it waits for the next message. */
    quiet?: boolean;
};
type IdleDeliverer = (sessionKey: string, notes: string[]) => Promise<void>;
export declare function beginShellKillCall(callId: string, sessionKey: string | undefined, command: string): void;
export declare function endShellKillCall(callId: string): void;
/** A small index lets an idle classic server restore watches without decoding every snapshot. */
export declare function restoreClassicShellWatches(cacheDir: string): Promise<void>;
/** Install classic idle delivery and unregister it when this host instance disposes. */
export declare function setShellCompletionIdleDeliver(deliver: IdleDeliverer): () => void;
/**
 * Called when a held Run can take notes, or when an idle deliverer should fire.
 * The language-model layer registers this to inject / enqueue host notes.
 */
export declare function setShellCompletionReadyHandler(handler: ((sessionKey: string) => void) | undefined): void;
export declare function beginShellCompletionCompaction(sessionKey: string): void;
export declare function endShellCompletionCompaction(sessionKey: string): void;
/** Parse AwaitShell `task_id` from replay-safety waitArgs JSON. */
export declare function shellIdFromWaitArgs(waitArgs: string): number | undefined;
export declare function rememberAwaitShell(sessionKey: string, shellId: number, callId?: string, runId?: string): void;
/**
 * Release an AwaitShell hold. `sawFinal` drops the completion permanently (the
 * model already saw the finished state). A still-running wait only unholds.
 */
export declare function releaseAwaitShell(sessionKey: string, shellId: number, sawFinal: boolean, callId?: string): void;
/** Resolve a completed AwaitShell display call to its shell hold. */
export declare function releaseAwaitShellCall(runId: string, callId: string, finalShellId?: number): void;
export declare function releaseRunAwaitShellCalls(runId: string): void;
/** Provider-answered terminal read that included a completion footer. */
export declare function markShellCompletionSeen(sessionKey: string, shellId: number): void;
/** Drop queued (not yet delivered) completions for a session after Stop. */
export declare function dropQueuedShellCompletions(sessionKey: string): void;
export declare function watchManagedShell(input: {
    sessionKey: string;
    shellId: number;
    command: string;
    recordPath: string;
    classicCacheDir?: string;
}): void;
/**
 * Track a native OpenCode 2.x backgrounded shell so host `<background-result>`
 * notices can be filtered (#150). Does not start the terminal-file poller.
 */
export declare function trackNativeShellNotice(input: {
    sessionKey: string;
    shellId: number;
    command: string;
    hostShellId?: string;
    view?: NativeShellView;
}): void;
/**
 * Whether an idle session can take this notice without a model turn: "drop"
 * when the model needs nothing more, "defer" when it can wait for the next
 * message because the session's own command killed the shell.
 */
export declare function quietShellNotice(sessionKey: string, note: string): "drop" | "defer" | undefined;
/** Count a deferred notice as reported; the caller keeps its text. */
export declare function deferShellNotice(sessionKey: string, note: string): void;
/**
 * Apply #150 one-report / AwaitShell-final / Stop rules to host-emitted
 * background-result notes for tracked native shells. Untracked notes pass.
 * Allowed notices are marked reported so duplicates are suppressed.
 * A caller saving deferred notes with the summary owns their next delivery.
 */
export declare function filterHostBackgroundResultNotes(sessionKey: string, notes: readonly string[], options?: {
    deferToNextTurn: boolean;
}): string[];
/** An adopted history import already reported these exact host notices. */
export declare function reportImportedShellNotices(sessionKey: string, notes: readonly string[]): void;
/** Read a terminal record's completion footer; undefined while still running. */
export declare function readTerminalCompletion(recordPath: string): ShellCompletionDetails | undefined;
/**
 * Consume ready completion notes for a session. No-op while that session is
 * compacting; the watcher re-notifies when compaction ends.
 */
export declare function takeReadyShellCompletionNotes(sessionKey: string): string[];
/** A taken classic completion that need not wake an idle session. */
export declare function isQuietClassicNote(sessionKey: string, note: string): boolean;
/** Persist consumption only when the host accepted the note, Cursor held it, or Stop discarded it. */
export declare function acknowledgeClassicShellNotes(sessionKey: string, notes: readonly string[]): void;
/** @returns true when an idle deliverer accepted the note. */
export declare function deliverIdleShellCompletions(sessionKey: string, notes: string[]): Promise<boolean>;
export type PersistedShellCompletions = {
    watches: Array<{
        shellId: number;
        command: string;
        recordPath: string;
        phase: ShellCompletionWatch["phase"];
        completion?: ShellCompletionDetails;
        hostShellId?: string;
        nativeHost?: boolean;
        view?: NativeShellView;
        pendingNote?: string;
        classicCacheDir?: string;
        quiet?: boolean;
    }>;
};
export declare function encodeShellCompletions(sessionKey: string): string | undefined;
export declare function restoreShellCompletions(sessionKey: string, blob: string | undefined): void;
export declare function forgetShellCompletions(sessionKey: string): void;
export declare function listShellCompletionsForTests(sessionKey?: string): ShellCompletionWatch[];
export declare function resetShellCompletionsForTests(): void;
export declare function shellIdFromTerminalPath(filePath: string): number | undefined;
export {};
