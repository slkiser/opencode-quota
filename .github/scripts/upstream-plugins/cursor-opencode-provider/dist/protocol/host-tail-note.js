import { isBackgroundResultHostNote } from "./host-notes.js";
// OpenCode appends host notes after tool results: system updates, plan-agent
// reminders, and detached tool media with a synthetic caption.
export const SYSTEM_UPDATE_OPEN = "<system-update>";
export const SYSTEM_UPDATE_CLOSE = "</system-update>";
export const SYSTEM_REMINDER_OPEN = "<system-reminder>";
const SYSTEM_REMINDER_CLOSE = "</system-reminder>";
const TOOL_MEDIA_CAPTION = "Attached media from tool result:";
// OpenCode 2 loads a nested AGENTS.md during a step as a synthetic user message
// of `Instructions from: <absolute path>\n<content>` blocks (the same text
// OpenCode 1 puts in a read's <system-reminder>). No marker reaches the provider.
export const OPENCODE_INSTRUCTIONS = /^Instructions from: (?:\/|[A-Za-z]:[\\/])/;
export function wrappedHostNote(text, open, close) {
    return text.startsWith(open) && text.endsWith(close);
}
export function isSystemReminder(text) {
    return wrappedHostNote(text.trim(), SYSTEM_REMINDER_OPEN, SYSTEM_REMINDER_CLOSE);
}
export function hostTailNote(message) {
    if (message.role === "system")
        return { notes: [message.content] };
    if (message.role !== "user" || !Array.isArray(message.content) || message.content.length === 0)
        return undefined;
    const [first, ...media] = message.content;
    if (first?.type === "text" && first.text === TOOL_MEDIA_CAPTION)
        return { media };
    const texts = [];
    let append = false;
    let reminderOnly = false;
    for (const part of message.content) {
        if (part.type !== "text")
            return undefined;
        const text = part.text.trim();
        if (wrappedHostNote(text, SYSTEM_UPDATE_OPEN, SYSTEM_UPDATE_CLOSE)
            || OPENCODE_INSTRUCTIONS.test(text)
            || isBackgroundResultHostNote(text)) {
            texts.push(text);
            append = true;
            continue;
        }
        if (isSystemReminder(text)) {
            reminderOnly = true;
            continue;
        }
        return undefined;
    }
    // Plan-mode reminders must not ride onto the tool result: they would tell
    // Cursor to keep planning after the user already approved execution.
    if (!append)
        return reminderOnly ? {} : undefined;
    return { notes: texts };
}
