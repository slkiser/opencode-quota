import { earlyRowHistoryText, parseEarlyRowToolCallId } from "../early-tool-rows.js";
import { CURSOR_PROVIDER_ID } from "../shared.js";
export const TOOL_RESULT_STATUS_KEY = "opencodeToolResult";
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value)
    ? value : undefined;
export function nativeToolFailure(value, refusal) {
    const envelope = record(value);
    const error = record(envelope?.error);
    const type = typeof error?.type === "string" && error.type ? error.type : "tool.execution";
    const message = typeof error?.message === "string" && error.message
        ? error.message : typeof value === "string" && value ? value : `OpenCode tool failed (${type})`;
    const content = Array.isArray(envelope?.content) ? envelope.content.flatMap(item => {
        const part = record(item);
        return part?.type === "text" && typeof part.text === "string" && part.text ? [part.text] : [];
    }).join("\n") : "";
    return { type, text: content ? `${message}\n\n${content}` : message,
        ...(refusal ? { refusal } : type === "permission.rejected" ? { refusal: "rejected" } : {}) };
}
const STOPPED_SHELL = /(?:^|\n)Command interrupted by the user (?:before it started|\(shell ID: [^)\n]+\)(?:; it is still being stopped)?)\.$/;
/**
 * OpenCode 2 reports a shell call the user stopped as an ordinary
 * `tool.execution` failure. Its message ends with this line; the `interrupted`
 * metadata beside it does not reach the prompt (v2.6.7
 * packages/core/src/shell/result.ts, tool/plugin/shell.ts).
 */
export function isStoppedShellFailure(toolName, error) {
    return toolName === "shell" && error !== undefined && STOPPED_SHELL.test(error);
}
/** The native tool hook preserves the underlying typed permission cause. */
export function nativeToolRefusal(error) {
    const seen = new Set();
    for (let depth = 0; depth < 16 && !seen.has(error); depth++) {
        seen.add(error);
        const cause = record(error);
        if (!cause)
            return undefined;
        if (cause._tag === "Permission.BlockedError")
            return "permission_denied";
        if (cause._tag === "Permission.CorrectedError" || cause._tag === "Permission.DeclinedError")
            return "rejected";
        error = cause.error;
    }
    return undefined;
}
/**
 * OpenCode replays a hosted tool as an adjacent call/result inside the
 * assistant message (session/runner/to-llm-message.ts, assistant). A closed
 * Cursor edit row is history, never a request for the next provider to edit.
 * Keep its input and typed outcome together, even for protocols that cannot
 * carry a hosted result. Local calls get their results in the next message, so
 * a row after one moves before the first: Responses sends message parts as
 * separate items, and some backends refuse an item between a call and its
 * output. Leave local calls and other providers' hosted tools in native form.
 */
function replayCursorRows(message, content) {
    const replay = [];
    let replayed = false;
    let firstCall;
    for (let i = 0; i < content.length; i++) {
        const call = record(content[i]);
        const hosted = call?.type === "tool-call" && call.providerExecuted === true;
        const reply = hosted ? record(content[i + 1]) : undefined;
        if (hosted && typeof call.id === "string" && parseEarlyRowToolCallId(call.id) &&
            reply?.type === "tool-result" && reply.providerExecuted === true &&
            reply.id === call.id && reply.name === call.name && record(reply.result)) {
            const row = { type: "text", text: earlyRowHistoryText({
                    id: call.id, name: call.name, input: call.input, result: reply.result,
                }) };
            if (firstCall === undefined)
                replay.push(row);
            else
                replay.splice(firstCall++, 0, row);
            replayed = true;
            i++;
            continue;
        }
        if (call?.type === "tool-call" && !hosted)
            firstCall ??= replay.length;
        replay.push(content[i]);
    }
    return replayed ? { ...message, content: replay } : message;
}
/** Metadata travels with each part, including history and independently loaded SDK copies. */
export function preserveNativeToolResults(messages, refusals = new Map(), providerID) {
    if (!Array.isArray(messages))
        return [];
    return messages.map(message => {
        const msg = record(message);
        if (!msg || !Array.isArray(msg.content))
            return message;
        // OpenCode forwards part metadata as provider options to the selected SDK.
        // Other providers need Cursor edit history, but no Cursor status metadata.
        if (providerID !== undefined && providerID !== CURSOR_PROVIDER_ID) {
            if (msg.role !== "assistant")
                return message;
            return replayCursorRows(msg, msg.content);
        }
        // The host lowers a hosted error inside an assistant message to text too.
        // Other assistant messages keep their identity.
        const hosted = msg.role === "assistant" && providerID === CURSOR_PROVIDER_ID
            && msg.content.some(part => record(part)?.type === "tool-result");
        if (msg.role !== "tool" && !hosted)
            return message;
        return { ...msg, content: msg.content.map(item => {
                const part = record(item);
                const result = record(part?.result);
                if (part?.type !== "tool-result" || typeof part.id !== "string" || !result
                    || typeof result.type !== "string" || !["error", "text", "json", "content"].includes(result.type))
                    return item;
                const metadata = record(part.providerMetadata);
                const cursor = record(metadata?.cursor);
                const status = result.type === "error"
                    ? { callID: part.id, status: "error", failure: nativeToolFailure(result.value, refusals.get(part.id)) }
                    : { callID: part.id, status: "completed" };
                return { ...part, providerMetadata: { ...metadata, cursor: { ...cursor, [TOOL_RESULT_STATUS_KEY]: status } } };
            }) };
    });
}
export function toolResultFailure(options, callID) {
    const status = record(record(record(options)?.cursor)?.[TOOL_RESULT_STATUS_KEY]);
    if (status?.callID !== callID || status.status !== "error")
        return undefined;
    const failure = record(status.failure);
    if (!failure || typeof failure.type !== "string" || typeof failure.text !== "string")
        return undefined;
    const refusal = failure.refusal === "permission_denied" || failure.refusal === "rejected" ? failure.refusal : undefined;
    return { type: failure.type, text: failure.text || `OpenCode tool failed (${failure.type || "tool.execution"})`,
        ...(refusal ? { refusal } : {}) };
}
