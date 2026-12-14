/**
 * Host notes (OpenCode `<system-update>` and read-tool instructions) in the
 * shapes Cursor's own clients give model-visible context:
 * - mid-turn, plain text in a `user_context` injection, as Cursor SDK
 *   `Run.steer` sends it (no wrapper: wrapped text was refused live);
 * - on a later user turn, a `<system_reminder>` block in the message text;
 * - provider notices about one exec result, as postToolUse hook context.
 */
/** Cursor CLI rejects a hook additional_context longer than this. */
export declare const HOOK_ADDITIONAL_CONTEXT_MAX_CHARS = 10000;
/** Stable delivery order survives asynchronous acknowledgements and Run recovery. */
export type HostNoteBatch = {
    notes: string[];
    order: number;
};
export type HookAdditionalContext = {
    hook_event_name: string;
    content: string;
};
/** Plain note text for one mid-turn injection, in host order. */
export declare function hostNoteText(notes: readonly string[]): string;
/**
 * One postToolUse hook context per note, trimmed like Cursor CLI's carrier.
 * A note over the CLI limit is split rather than dropped, so no text is lost.
 */
export declare function hostNoteHookContexts(notes: readonly string[]): HookAdditionalContext[];
/** One `<system_reminder>` block per note, for a user turn's text. */
export declare function wrapHostNoteForCursor(text: string): string;
export declare function wrapHostNotesForCursor(notes: readonly string[]): string[];
export declare function encodePersistedHostNotes(notes: readonly string[]): string | undefined;
export declare function decodePersistedHostNotes(blob: string | undefined): string[];
/**
 * Unwrap OpenCode `<system-update>` blocks. One host message may hold several
 * (joined by `hostTailNote`); text that is not only such blocks stays as is.
 * Each block ends at the first closing tag after its opening tag. The scan is
 * linear: host text is untrusted, and a lazy regex rescans from every unclosed
 * opening tag.
 */
export declare function hostNoteBody(text: string): string;
/** True when `text` is (or unwraps to) a final OpenCode background-result completion notice. */
export declare function isBackgroundCompletionNote(text: string): boolean;
/** True when a host message part is a final background-result notice (for `hostTailNote`). */
export declare function isBackgroundResultHostNote(text: string): boolean;
export declare function isShellCompletionNote(text: string): boolean;
/**
 * Format one managed-shell completion in the host's background-result shape so
 * recognition, compaction filtering, and native OpenCode notices share one path.
 */
export declare function formatShellCompletionNote(input: {
    shellId: string;
    command: string;
    state: "completed" | "cancelled" | "error";
    text: string;
}): string;
