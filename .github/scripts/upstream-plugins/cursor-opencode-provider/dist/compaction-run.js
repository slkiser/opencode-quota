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
import { CursorAuthError, CursorLocalCancellationError, CursorProviderError } from "./errors.js";
import { decodeFramePayload } from "./protocol/framing.js";
import { decodeMessage } from "./protocol/messages.js";
import { handleKvServerMessage } from "./protocol/kv.js";
import { buildHeartbeat, buildCancelAction } from "./protocol/request.js";
import { buildRequestContextResult } from "./protocol/tools.js";
import { getConversationBlob } from "./protocol/blob-store.js";
import { writeStreamMessage } from "./stream-write.js";
import { trace } from "./debug.js";
export const compactionFailureMessages = {
    "model-resolution": "Cursor compaction could not resolve the selected model and variant",
    "run-target": "Cursor compaction could not prepare its Run",
    "run-owner": "Cursor compaction could not proceed while another provider instance owns the session's Run",
    "run-busy": "Cursor compaction could not proceed while the session's Run is busy",
    "held-run": "Cursor compaction could not finish the held Run",
    "history-import": "Cursor compaction could not import the session history",
    "session-changed": "Cursor compaction stopped because the session changed",
    "summary-run": "Cursor compaction could not complete its summary Run",
    "login": "Cursor compaction could not authenticate the request",
    "cancelled": "Cursor compaction was cancelled",
};
/**
 * Fixed refusal labels that may cross the OpenCode 2 compaction-hook boundary
 * (`event.options` is host storage): a Connect code the service named, plus one
 * classified policy block. Never a provider message, ErrorDetails, request or
 * arbitrary code, so the saved error cannot persist raw provider detail.
 */
const compactionReasons = {
    "anthropic-policy": " (invalid_argument). Request blocked by Anthropic under its usage policy.",
    invalid_argument: " (invalid_argument)",
    permission_denied: " (permission_denied)",
    failed_precondition: " (failed_precondition)",
    out_of_range: " (out_of_range)",
    unauthenticated: " (unauthenticated)",
};
/** The refusal Cursor's error names for an Anthropic policy block on the failed Run. */
const ANTHROPIC_POLICY_REFUSAL = "Request blocked by Anthropic";
/**
 * The fixed refusal for a failed compaction Run, walking the cause chain the
 * way `compactionFailure` does. An Anthropic policy block (Connect
 * `invalid_argument` refusing with that title) gets its own label; other
 * recognized codes cross as themselves. The numeric ErrorDetails enum is not
 * consulted: it is not in this package's contracts, and the code plus the
 * title already name the refusal. Unknown errors carry no code, so the saved
 * message keeps only the failed step.
 */
export function compactionCode(error) {
    for (let depth = 0; depth < 8 && error instanceof Error; depth++, error = error.cause) {
        if (!(error instanceof CursorProviderError))
            continue;
        if (error.code === "invalid_argument" && error.message.includes(ANTHROPIC_POLICY_REFUSAL)) {
            return "anthropic-policy";
        }
        if (error.code && error.code !== "anthropic-policy" && Object.hasOwn(compactionReasons, error.code)) {
            return error.code;
        }
    }
    return undefined;
}
/** The fixed suffix a saved compaction error names the refusal with, or "". */
export function compactionReason(code) {
    return typeof code === "string" && Object.hasOwn(compactionReasons, code)
        ? compactionReasons[code] : "";
}
// Record where the failure occurred without wrapping it or changing its retry classification.
const compactionFailures = new WeakMap();
export function markCompactionFailure(error, failure) {
    if (error instanceof Error && !compactionFailures.has(error))
        compactionFailures.set(error, failure);
}
/** The host receives only an enumerated reason. The detailed cause stays in the provider trace. */
export function compactionFailure(error, fallback) {
    let reason;
    for (let depth = 0; depth < 8 && error instanceof Error; depth++) {
        if (error instanceof CursorLocalCancellationError)
            return "cancelled";
        if (error instanceof CursorAuthError)
            return "login";
        reason ??= compactionFailures.get(error);
        error = error.cause;
    }
    return reason ?? fallback;
}
/** A summarize Run that ended without a usable summary. Final: the compaction fails. */
export class CursorSummarizeError extends CursorProviderError {
    constructor(message, options) {
        super(message, { ...options, origin: "server", transient: false, replaySafe: false, retryable: false });
        this.name = "CursorSummarizeError";
        if (options?.failure)
            markCompactionFailure(this, options.failure);
    }
}
/**
 * A summarize Run that finished without a summary the conversation can resume
 * from: Cursor reported the summary `failed`, or the text is empty or
 * degenerate. The caller asks once more, then fails the compaction.
 */
export class CursorUnusableSummaryError extends CursorSummarizeError {
    constructor(message, options) {
        super(message, options);
        this.name = "CursorUnusableSummaryError";
    }
}
/**
 * Shortest summary text accepted once model marker tokens are removed. Cursor
 * writes its summaries to a sectioned template: 74 of 75 live summaries in
 * issue #208 were 3,783 to 9,491 characters, even for a three-message
 * conversation; the other was `[toxicity=0]<bos>`.
 */
export const MIN_SUMMARY_CHARS = 100;
// Special tokens (`<|endoftext|>`, `<bos>`, `</s>`) and classifier tags (`[toxicity=0]`).
const MARKER_TOKENS = /<\|[^|<>\s]{1,40}\|>|<\/?(?:bos|eos|pad|unk|s)>|\[[a-z_]{1,30}=[^\]\s]{0,20}\]/gi;
let minSummaryChars = MIN_SUMMARY_CHARS;
/** True for summary text that is model marker tokens, or too short to carry a conversation. */
export function isDegenerateSummary(text) {
    return text.replace(MARKER_TOKENS, "").trim().length < minSummaryChars;
}
/** Test hook: lets fixtures use short placeholder summaries. Omit the argument to restore the floor. */
export function setMinSummaryCharsForTests(chars) {
    minSummaryChars = chars ?? MIN_SUMMARY_CHARS;
}
function preview(text) {
    return JSON.stringify(text.length > 80 ? `${text.slice(0, 80)}…` : text);
}
function bytesOf(raw) {
    if (raw instanceof Uint8Array)
        return raw;
    if (Array.isArray(raw))
        return Uint8Array.from(raw);
    return undefined;
}
/**
 * Summary text from a checkpoint's `summary` blob (#6 → ConversationSummary):
 * `undefined` when the checkpoint holds no summary we can read, otherwise the
 * stored text, which may be blank.
 */
export function checkpointSummaryText(checkpoint, blob) {
    if (!checkpoint?.length)
        return undefined;
    try {
        const state = decodeMessage("ConversationStateStructure", checkpoint);
        const id = bytesOf(state.summary);
        const data = id?.length ? blob(id) : undefined;
        if (!data)
            return undefined;
        // A stored summary with empty text encodes to zero bytes: it is there, and blank.
        const text = data.length ? decodeMessage("ConversationSummary", data).summary : "";
        return typeof text === "string" ? text : "";
    }
    catch {
        return undefined;
    }
}
/**
 * Pump one already-opened `summarize_action` Run to `turn_ended`. Any exec other
 * than the request-context probe is unexpected here: the Run is cancelled and
 * the summary fails rather than answering a tool call no host asked for.
 */
export async function pumpSummarizeRun(stream, input, deps) {
    const kvSession = {
        blobs: new Map(),
        conversationId: input.blobs.conversationId,
    };
    const write = async (message, operation) => {
        await writeStreamMessage(stream, message, operation, () => !stream.isClosed());
    };
    const heartbeat = setInterval(() => {
        if (stream.isClosed())
            return;
        void writeStreamMessage(stream, buildHeartbeat(), "summarize heartbeat", () => !stream.isClosed())
            .catch(() => { });
    }, input.heartbeatMs);
    heartbeat.unref?.();
    let cancelled = false;
    let cancelDeadline;
    // Like a turn's Stop: send cancel_action, then drain until Cursor ends the
    // Run (its frames are ignored). Destroying at once would reset the stream
    // with the cancel still buffered. The grace is fixed: frames Cursor keeps
    // sending renew the read-idle watchdog, so only this deadline ends the drain.
    const cancel = () => {
        if (cancelled)
            return;
        cancelled = true;
        cancelDeadline = setTimeout(() => {
            trace(`summarize: Cursor did not end the cancelled Run conversationId=${input.conversationId}; closing it`);
            stream.destroy();
        }, input.cancelGraceMs ?? 3_000);
        cancelDeadline.unref?.();
        void writeStreamMessage(stream, buildCancelAction("Host stopped the compaction"), "summarize cancel")
            .catch(() => stream.destroy());
    };
    input.signal?.addEventListener("abort", cancel, { once: true });
    if (input.signal?.aborted)
        cancel();
    let summary = "";
    let summaryFailed = false;
    let checkpoint;
    let turnEnded;
    try {
        for await (const frame of stream.frames()) {
            if (cancelled) {
                // Draining after a Stop: nothing Cursor still sends is kept, but blob
                // and request-context probes are answered so Cursor can end the Run.
                if (frame.flags & 0x02)
                    break;
                const drained = decodeMessage("AgentServerMessage", decodeFramePayload(frame));
                if (drained.interaction_update?.turn_ended)
                    break;
                const kv = drained.kv_server_message;
                const handled = kv ? handleKvServerMessage(kv, kvSession) : null;
                if (handled)
                    await write(handled.reply, `summarize drain kv ${handled.kind} id=${handled.id}`);
                const exec = drained.exec_server_message;
                if (exec?.request_context_args) {
                    await write(buildRequestContextResult(exec.id ?? 0, input.requestContext), "summarize drain request-context");
                }
                continue;
            }
            if (frame.flags & 0x02) {
                const payload = frame.payload.length > 0 ? new TextDecoder().decode(decodeFramePayload(frame)) : "";
                throw payload ? deps.endStreamError(payload) : new CursorSummarizeError("Cursor ended the summary Run before turn_ended");
            }
            const asm = decodeMessage("AgentServerMessage", decodeFramePayload(frame));
            const iu = asm.interaction_update;
            if (iu) {
                if (iu.summary_started)
                    trace(`summarize: started conversationId=${input.conversationId}`);
                if (iu.summary) {
                    const text = iu.summary.summary;
                    if (typeof text === "string")
                        summary = text;
                }
                if (iu.summary_completed) {
                    const completed = iu.summary_completed;
                    const hook = completed.hook_message;
                    if (completed.failed === true)
                        summaryFailed = true;
                    trace(`summarize: completed conversationId=${input.conversationId} chars=${summary.length}` +
                        (completed.failed === true ? " failed=true" : "") +
                        (completed.fallback === true ? " fallback=true" : "") +
                        (typeof hook === "string" && hook ? ` hookMessage=${JSON.stringify(hook.slice(0, 200))}` : ""));
                }
                if (iu.turn_ended) {
                    turnEnded = iu.turn_ended;
                    break;
                }
                continue;
            }
            const checkpointRaw = bytesOf(asm.conversation_checkpoint_update);
            if (checkpointRaw?.length) {
                checkpoint = Uint8Array.from(checkpointRaw);
                input.onCheckpoint?.(checkpoint);
                continue;
            }
            const kv = asm.kv_server_message;
            if (kv) {
                const handled = handleKvServerMessage(kv, kvSession);
                if (handled)
                    await write(handled.reply, `summarize kv ${handled.kind} id=${handled.id}`);
                continue;
            }
            const exec = asm.exec_server_message;
            if (exec) {
                const execId = exec.id ?? 0;
                if (exec.request_context_args) {
                    await write(buildRequestContextResult(execId, input.requestContext), `summarize request-context id=${execId}`);
                    continue;
                }
                const kind = Object.keys(exec).find((key) => key.endsWith("_args")) ?? "unknown";
                trace(`summarize: unexpected exec ${kind} id=${execId}; cancelling the summary Run`);
                await write(buildCancelAction("Summarization runs no tools"), "summarize cancel");
                throw new CursorSummarizeError(`Cursor asked for ${kind} during a summary`);
            }
            if (asm.interaction_query) {
                await write(buildCancelAction("Summarization answers no questions"), "summarize cancel");
                throw new CursorSummarizeError("Cursor sent an interaction query during a summary");
            }
            // exec_server_control_message and anything newer carry nothing for a summary.
        }
        if (cancelled || input.signal?.aborted)
            throw new CursorLocalCancellationError("Cursor summary cancelled");
        if (!turnEnded)
            throw new CursorSummarizeError("Cursor ended the summary Run before turn_ended");
        if (input.expect === "turn") {
            if (!checkpoint)
                throw new CursorSummarizeError("Cursor's import turn returned no checkpoint");
            return { summary: "", source: "update", checkpoint, turnEnded };
        }
        if (summaryFailed)
            throw new CursorUnusableSummaryError("Cursor reported that the summary failed");
        // The checkpoint's summary is what the conversation resumes from; the
        // update text is what the host keeps. Both must be usable.
        const fromCheckpoint = checkpointSummaryText(checkpoint, (id) => kvSession.blobs.get(Buffer.from(id).toString("hex")) ?? getConversationBlob(kvSession.conversationId, id));
        const text = summary.trim() ? summary : fromCheckpoint;
        if (!text?.trim())
            throw new CursorUnusableSummaryError("Cursor's summary Run returned no summary");
        for (const [where, candidate] of [["summary", text], ["checkpoint summary", fromCheckpoint]]) {
            if (candidate !== undefined && isDegenerateSummary(candidate)) {
                throw new CursorUnusableSummaryError(`Cursor's ${where} is not usable (${candidate.length} chars: ${preview(candidate)})`);
            }
        }
        return { summary: text, source: summary.trim() ? "update" : "checkpoint", checkpoint, turnEnded };
    }
    finally {
        clearInterval(heartbeat);
        clearTimeout(cancelDeadline);
        input.signal?.removeEventListener("abort", cancel);
        stream.destroy();
    }
}
