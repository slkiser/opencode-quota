import { earlyRowHistoryText, parseEarlyRowToolCallId } from "./early-tool-rows.js";
import { CURSOR_PROVIDER_ID } from "./shared.js";
import { restoreOpenCodeTimeout, withHostShellExitNotice } from "./shell-timeout.js";
/**
 * OpenCode 1 exposes interrupted partial output as successful SDK output:
 * https://github.com/anomalyco/opencode/blob/v1.18.31/packages/opencode/src/session/message-v2.ts#L325-L346
 * Its shell also completes with exit:null after cancellation and appends its
 * own metadata block (tool/shell.ts L542-L589). Preserve failure in the model
 * projection while retaining progress text. A timed-out shell is stored with
 * a display notice in place of that block and only `state.output` reaches the
 * model, so the projection restores the block. A non-zero exit lives only in
 * metadata, so the projection appends it as OpenCode 2 does. Stored messages
 * are not mutated.
 */
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value) ? value : undefined;
/** The progress text of a call OpenCode 1 stopped; undefined for any other state. */
function interruptedProgress(tool, state) {
    const metadata = record(state.metadata);
    if (state.status === "error" && metadata?.interrupted === true) {
        return typeof metadata.output === "string" ? metadata.output : "";
    }
    // Null exit and the native trailing block must agree. Ordinary successful
    // stdout can legitimately contain the same words or markup.
    return state.status === "completed" && tool === "bash" && metadata?.exit === null
        && typeof state.output === "string" && /<shell_metadata>\r?\nUser aborted the command\r?\n<\/shell_metadata>\s*$/.test(state.output)
        ? state.output : undefined;
}
/** Ids of the Cursor calls in these stored messages that OpenCode 1 stopped before they finished. */
export function classicInterruptedCalls(messages) {
    return messages.flatMap((message) => {
        const parts = record(message)?.parts;
        if (!Array.isArray(parts))
            return [];
        return parts.flatMap((item) => {
            const part = record(item);
            const state = record(part?.state);
            return part?.type === "tool" && typeof part.callID === "string" && part.callID.startsWith("cursor_")
                && state && interruptedProgress(part.tool, state) !== undefined ? [part.callID] : [];
        });
    });
}
export function normalizeClassicInterruptedResults(messages) {
    return messages.map(message => {
        const msg = record(message);
        if (!msg || !Array.isArray(msg.parts))
            return message;
        return { ...msg, parts: msg.parts.map(item => {
                const part = record(item);
                const state = record(part?.state);
                if (part?.type !== "tool" || typeof part.callID !== "string" || !part.callID.startsWith("cursor_") || !state)
                    return item;
                const metadata = record(state.metadata);
                const timeoutMs = metadata?.cursorShellTimeoutMs;
                if (state.status === "completed" && part.tool === "bash" && typeof state.output === "string"
                    && typeof timeoutMs === "number" && Number.isSafeInteger(timeoutMs) && timeoutMs >= 0) {
                    return { ...part, state: { ...state, output: restoreOpenCodeTimeout(state.output, timeoutMs) } };
                }
                const exit = metadata?.exit;
                if (state.status === "completed" && part.tool === "bash" && typeof state.output === "string"
                    && typeof exit === "number" && Number.isSafeInteger(exit) && exit > 0) {
                    return { ...part, state: { ...state, output: withHostShellExitNotice(state.output, exit) } };
                }
                const progress = interruptedProgress(part.tool, state);
                if (progress === undefined)
                    return item;
                const message = typeof state.error === "string" && state.error ? state.error : "Tool execution interrupted";
                const { output: _output, title: _title, attachments: _attachments, ...base } = state;
                return { ...part, state: { ...base, status: "error", error: progress ? `${message}\n\n${progress}` : message,
                        metadata: { ...metadata, interrupted: false } } };
            }) };
    });
}
/**
 * Cursor edit status rows as history for another provider's request. OpenCode 1
 * replays a hosted call and its result inside the assistant message
 * (session/message-v2.ts). The AI SDK's OpenAI Chat converters drop that result
 * and keep the call, and its Responses converter references the row's id as
 * OpenAI's own item. A row after one of the step's host calls moves before the
 * first: Responses sends the parts as separate items, and some backends refuse
 * an item between a call and its output. The hook input names no model; the
 * request uses the last user message's (session/prompt.ts). Stored messages are
 * not mutated.
 */
export function replayClassicCursorRows(messages) {
    const user = messages.map(message => record(record(message)?.info)).filter(info => info?.role === "user").at(-1);
    const providerID = record(user?.model)?.providerID;
    if (typeof providerID !== "string" || providerID === CURSOR_PROVIDER_ID)
        return [...messages];
    return messages.map(message => {
        const msg = record(message);
        if (record(msg?.info)?.role !== "assistant" || !Array.isArray(msg?.parts))
            return message;
        const parts = [];
        let replayed = false;
        let firstCall;
        for (const item of msg.parts) {
            const part = record(item);
            const state = record(part?.state);
            const hosted = record(part?.metadata)?.providerExecuted === true;
            if (part?.type === "tool" && state && hosted
                && typeof part.callID === "string" && parseEarlyRowToolCallId(part.callID)) {
                // OpenCode 1.x session/message-v2.ts and session/compaction.ts mask pruned
                // output on tool parts. This conversion to text bypasses both checks.
                const result = state.status === "completed"
                    ? { type: "text", value: record(state.time)?.compacted ? "[Old tool result content cleared]" : state.output }
                    : { type: "error", value: state.status === "error" ? state.error : "[Tool execution was interrupted]" };
                const row = {
                    id: part.id, sessionID: part.sessionID, messageID: part.messageID, type: "text",
                    text: earlyRowHistoryText({ id: part.callID, name: part.tool, input: state.input, result }),
                };
                if (firstCall === undefined)
                    parts.push(row);
                else
                    parts.splice(firstCall++, 0, row);
                replayed = true;
                continue;
            }
            if (part?.type === "step-start")
                firstCall = undefined;
            else if (part?.type === "tool" && !hosted)
                firstCall ??= parts.length;
            parts.push(item);
        }
        return replayed ? { ...msg, parts } : message;
    });
}
