/** Ids of the Cursor calls in these stored messages that OpenCode 1 stopped before they finished. */
export declare function classicInterruptedCalls(messages: readonly unknown[]): string[];
export declare function normalizeClassicInterruptedResults(messages: readonly unknown[]): any[];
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
export declare function replayClassicCursorRows(messages: readonly unknown[]): any[];
