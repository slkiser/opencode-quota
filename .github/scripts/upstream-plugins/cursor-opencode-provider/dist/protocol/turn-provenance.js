import { createHash } from "node:crypto";
import { parseEarlyRowToolCallId } from "../early-tool-rows.js";
import { hostTailNote, isSystemReminder } from "./host-tail-note.js";
// A sticky Cursor conversation only knows what Cursor itself produced. When the
// host answers a turn with another model (another provider or a local model)
// and then comes back, resuming the old checkpoint hides that work from Cursor.
// A direct switch between two Cursor models is not foreign history: like the
// Cursor CLI, the next Run resumes the same conversation with the new model.
// Remember what this provider emitted in its most recent step per OpenCode
// session so the next fresh Run can tell whether the host's latest assistant
// turn is ours.
/** Mirrors MAX_TURN_STATE_SESSIONS; evicted sessions re-hydrate from disk. */
export const MAX_PROVENANCE_SESSIONS = 256;
// Per-session footprint stays small: a step is identified by its first tool
// call ids and the first 4 KiB of its text (and of its reasoning plus text),
// which is enough to tell turns apart.
const MAX_TOOL_CALL_IDS = 64;
const MAX_TEXT_CHARS = 4 * 1024;
/** OpenCode 2 opens a compacted history with its summary as a user message. */
const HOST_SUMMARY_OPEN = "<conversation-checkpoint>\n";
const provenanceBySession = new Map();
function normalizeText(text) {
    return text.replace(/\s+/g, "");
}
/** A user message the host did not write itself: its notes can land between a request and the answer. */
function requestText(message) {
    if (message.role !== "user" || hostTailNote(message))
        return undefined;
    // OpenCode 1.x session/reminders.ts appends text parts. A plugin can do the same
    // on the live request only. OpenCode 2.x session/runner/to-llm-message.ts
    // keeps user text in its own part. Preserve literal tags inside that text.
    const text = message.content.flatMap((part) => part.type === "text" && !isSystemReminder(part.text) ? [part.text] : []).join("\n");
    return text.startsWith(HOST_SUMMARY_OPEN) ? undefined : normalizeText(text);
}
export function isHostSummary(message) {
    return message.role === "user" && message.content.some((part) => part.type === "text" && part.text.startsWith(HOST_SUMMARY_OPEN));
}
/** The latest user request before `end`. */
export function stepRequest(prompt, end = prompt.length) {
    const requests = prompt.slice(0, end).map(requestText).filter((text) => text !== undefined);
    const latest = requests.at(-1);
    if (latest === undefined)
        return undefined;
    return {
        users: requests.length,
        digest: createHash("sha256").update(latest).digest("hex").slice(0, 16),
        repeats: requests.filter((text) => text === latest).length,
    };
}
function touch(sessionKey, entry) {
    provenanceBySession.delete(sessionKey);
    provenanceBySession.set(sessionKey, entry);
    while (provenanceBySession.size > MAX_PROVENANCE_SESSIONS) {
        const oldest = provenanceBySession.keys().next().value;
        if (!oldest)
            break;
        provenanceBySession.delete(oldest);
    }
    return entry;
}
function entryFor(sessionKey, conversationId) {
    const existing = provenanceBySession.get(sessionKey);
    if (existing && existing.conversationId === conversationId)
        return touch(sessionKey, existing);
    // A Run rebuilt in a new conversation goes on with the same host step.
    const begunRequest = existing?.begunRequest;
    return touch(sessionKey, {
        conversationId, toolCallIds: [], text: "", textWithReasoning: "", stepPending: false,
        ...(begunRequest ? { begunRequest, request: begunRequest } : {}),
    });
}
function appendCapped(value, delta) {
    return value.length < MAX_TEXT_CHARS ? (value + delta).slice(0, MAX_TEXT_CHARS) : value;
}
function hasContent(step) {
    return step.toolCallIds.length > 0 || !!step.text || !!step.textWithReasoning || !!step.settledToolNotice;
}
function copyStep(step) {
    return {
        toolCallIds: [...step.toolCallIds],
        text: step.text,
        textWithReasoning: step.textWithReasoning,
        ...(step.settledToolNotice ? { settledToolNotice: step.settledToolNotice } : {}),
        ...(step.imported ? { imported: true } : {}),
        ...(step.request ? { request: step.request } : {}),
        ...(step.summarized ? { summarized: step.summarized } : {}),
    };
}
function contentEntry(sessionKey, conversationId) {
    const entry = entryFor(sessionKey, conversationId);
    if (entry.stepPending) {
        entry.previous = hasContent(entry) ? copyStep(entry) : undefined;
        entry.stepPending = false;
        entry.unfinished = true;
        entry.toolCallIds = [];
        entry.text = "";
        entry.textWithReasoning = "";
        delete entry.settledToolNotice;
        delete entry.imported;
        delete entry.summarized;
        entry.request = entry.begunRequest;
    }
    return entry;
}
/**
 * Mark the start of one host step (one doStream). The previous step stays
 * recorded until this one emits content, because hosts drop empty assistant
 * turns from history. `prompt` is the host's, before this provider leaves anything out.
 */
export function beginEmittedStep(sessionKey, conversationId, prompt) {
    const entry = entryFor(sessionKey, conversationId);
    entry.stepPending = true;
    entry.begunRequest = prompt && stepRequest(prompt);
}
/**
 * Whether the host step that began last asked for the user message at `end - 1`.
 * `textOnly`: `prompt` is not the host's whole history, so only the words count.
 */
export function beganWithRequest(sessionKey, prompt, end, textOnly = false) {
    const begun = provenanceBySession.get(sessionKey)?.begunRequest;
    const request = begun && stepRequest(prompt, end);
    return !!request && request.digest === begun.digest
        && (textOnly || (request.users === begun.users && request.repeats === begun.repeats));
}
/** Record one stream part this provider handed to the host. */
export function recordEmittedPart(sessionKey, conversationId, part) {
    if ((part.type === "text-delta" || part.type === "reasoning-delta") && typeof part.delta === "string") {
        const delta = normalizeText(part.delta);
        if (!delta)
            return;
        const entry = contentEntry(sessionKey, conversationId);
        entry.textWithReasoning = appendCapped(entry.textWithReasoning, delta);
        if (part.type === "text-delta")
            entry.text = appendCapped(entry.text, delta);
        return;
    }
    if (part.type === "tool-call" && typeof part.toolCallId === "string" && part.toolCallId) {
        const entry = contentEntry(sessionKey, conversationId);
        if (entry.toolCallIds.length < MAX_TOOL_CALL_IDS)
            entry.toolCallIds.push(part.toolCallId);
    }
}
/** The host step's stream finished normally; an empty step leaves the previous one recorded. */
export function finishEmittedStep(sessionKey, conversationId) {
    const entry = provenanceBySession.get(sessionKey);
    if (!entry || entry.conversationId !== conversationId || entry.stepPending)
        return;
    entry.unfinished = false;
    entry.previous = undefined;
}
/**
 * Record a compaction summary as this provider's step. `inPlace`: the
 * conversation it summarized held the whole history, so one that ends on the
 * tail the host kept is still this conversation's. An import saw only the part
 * before that tail.
 */
export function recordSummaryStep(sessionKey, conversationId, summary, inPlace) {
    const entry = entryFor(sessionKey, conversationId);
    // A second compaction with no step between them keeps the same tail.
    const covered = entry.summarized ?? copyStep(entry);
    beginEmittedStep(sessionKey, conversationId);
    recordEmittedPart(sessionKey, conversationId, { type: "text-delta", delta: summary });
    finishEmittedStep(sessionKey, conversationId);
    if (inPlace && hasContent(covered))
        entryFor(sessionKey, conversationId).summarized = covered;
}
/** OpenCode 2 keeps no messages beside Cursor's summary, so it replaces the recorded step too. */
export function noteHistorySummarized(sessionKey, conversationId) {
    const entry = entryFor(sessionKey, conversationId);
    entry.request = { users: 0, digest: "", repeats: 0, ...entry.request, summarized: true };
}
/** The finished step goes on in the same host step (a progress-only continuation Run). */
export function resumeEmittedStep(sessionKey, conversationId) {
    const entry = provenanceBySession.get(sessionKey);
    if (!entry || entry.conversationId !== conversationId || entry.stepPending)
        return;
    entry.unfinished = true;
}
/**
 * Bind provenance to the conversation a Run was opened on. A reminted
 * conversation can recognize the latest assistant step it actually imported.
 */
export function trackTurnProvenance(sessionKey, conversationId, imported) {
    const entry = entryFor(sessionKey, conversationId);
    if (imported) {
        entry.text = appendCapped("", normalizeText(imported.text));
        entry.textWithReasoning = entry.text;
        entry.toolCallIds = imported.toolCallIds.slice(0, MAX_TOOL_CALL_IDS);
        entry.imported = true;
        entry.request = imported.request;
        delete entry.summarized;
    }
}
/** Tool results reached Cursor, or a checkpoint now holds every one it received. */
export function noteUnsavedResults(sessionKey, conversationId, unsaved) {
    const entry = entryFor(sessionKey, conversationId);
    if (unsaved)
        entry.unsavedResults = true;
    else
        delete entry.unsavedResults;
}
/** The turn ended: results still unsaved now stay outside the conversation's checkpoint. */
export function endTurnResults(sessionKey, conversationId) {
    const entry = provenanceBySession.get(sessionKey);
    if (entry?.conversationId !== conversationId || !entry.unsavedResults)
        return;
    delete entry.unsavedResults;
    entry.checkpointIncomplete = true;
}
export function recordSettledToolNotice(sessionKey, conversationId, notice) {
    const entry = entryFor(sessionKey, conversationId);
    const text = normalizeText(notice);
    if (entry.settledToolNotice === text)
        return false;
    entry.settledToolNotice = text;
    return true;
}
export function getTurnProvenance(sessionKey) {
    const entry = provenanceBySession.get(sessionKey);
    if (!entry)
        return undefined;
    return {
        conversationId: entry.conversationId,
        ...copyStep(entry),
        ...(entry.unfinished ? { unfinished: true } : {}),
        ...(entry.unfinished && entry.previous ? { previous: copyStep(entry.previous) } : {}),
        ...(entry.checkpointIncomplete ? { checkpointIncomplete: true } : {}),
        ...(entry.unsavedResults ? { unsavedResults: true } : {}),
        ...(entry.begunRequest ? { begunRequest: entry.begunRequest } : {}),
    };
}
export function restoreTurnProvenance(sessionKey, value) {
    touch(sessionKey, {
        conversationId: value.conversationId,
        ...copyStep(value),
        ...(value.unfinished ? { unfinished: true } : {}),
        ...(value.unfinished && value.previous ? { previous: copyStep(value.previous) } : {}),
        ...(value.checkpointIncomplete ? { checkpointIncomplete: true } : {}),
        ...(value.unsavedResults ? { unsavedResults: true } : {}),
        ...(value.begunRequest ? { begunRequest: value.begunRequest } : {}),
        stepPending: false,
    });
}
export function forgetTurnProvenance(sessionKey) {
    provenanceBySession.delete(sessionKey);
}
export function resetTurnProvenanceForTests() {
    provenanceBySession.clear();
}
export function serializeTurnProvenance(value) {
    return JSON.stringify(value);
}
function parseRequest(value) {
    if (typeof value?.users !== "number" || typeof value.digest !== "string" || typeof value.repeats !== "number")
        return undefined;
    return {
        users: value.users, digest: value.digest, repeats: value.repeats,
        ...(value.summarized === true ? { summarized: true } : {}),
    };
}
function parseStep(value, summary = true) {
    const request = parseRequest(value.request);
    return {
        toolCallIds: Array.isArray(value.toolCallIds)
            ? value.toolCallIds.filter((id) => typeof id === "string").slice(0, MAX_TOOL_CALL_IDS)
            : [],
        text: typeof value.text === "string" ? value.text.slice(0, MAX_TEXT_CHARS) : "",
        textWithReasoning: typeof value.textWithReasoning === "string"
            ? value.textWithReasoning.slice(0, MAX_TEXT_CHARS)
            : "",
        ...(typeof value.settledToolNotice === "string"
            ? { settledToolNotice: value.settledToolNotice.slice(0, MAX_TEXT_CHARS) }
            : {}),
        ...(value.imported === true ? { imported: true } : {}),
        ...(request ? { request } : {}),
        ...(summary && value.summarized && typeof value.summarized === "object"
            ? { summarized: parseStep(value.summarized, false) }
            : {}),
    };
}
export function parseTurnProvenance(raw) {
    try {
        const value = JSON.parse(raw);
        if (typeof value.conversationId !== "string" || !value.conversationId)
            return undefined;
        const unfinished = value.unfinished === true;
        const previous = unfinished && value.previous && typeof value.previous === "object"
            ? parseStep(value.previous)
            : undefined;
        const begunRequest = parseRequest(value.begunRequest);
        return {
            conversationId: value.conversationId,
            ...parseStep(value),
            ...(unfinished ? { unfinished } : {}),
            ...(previous ? { previous } : {}),
            ...(value.checkpointIncomplete === true ? { checkpointIncomplete: true } : {}),
            ...(value.unsavedResults === true ? { unsavedResults: true } : {}),
            ...(begunRequest ? { begunRequest } : {}),
        };
    }
    catch {
        return undefined;
    }
}
/**
 * Decide whether the host history moved past this Cursor conversation.
 * Returns undefined when there is no evidence either way (no record for this
 * conversation, or no assistant turn yet), so unknown state never forces a
 * rebase. `latestAnswer` is who the host says wrote the prompt's last answer.
 */
export function detectForeignHistory(input) {
    if (!input.sessionKey)
        return undefined;
    const entry = provenanceBySession.get(input.sessionKey);
    if (!entry || entry.conversationId !== input.conversationId)
        return undefined;
    const at = input.prompt.map((message) => message.role).lastIndexOf("assistant");
    const lastAssistant = input.prompt[at];
    if (lastAssistant?.role !== "assistant" || !Array.isArray(lastAssistant.content))
        return undefined;
    const host = messageWords(lastAssistant);
    // A turn carrying only typed reasoning gives no evidence either way.
    if (host.toolCallIds.length === 0 && !host.text)
        return undefined;
    const matchesStep = (step) => (host.toolCallIds.length === 0 && step.settledToolNotice === host.textWithReasoning) || host.toolCallIds.some((id) => step.toolCallIds.includes(id))
        || (sameWords(step, host) && !answeredElsewhere(step, input.prompt, at))
        // The tail OpenCode 1.x kept ends on the step the summary covered. Another
        // model can repeat both its request and its words, so the host must name the writer.
        || (!!step.summarized && (host.toolCallIds.length > 0
            ? host.toolCallIds.some((id) => step.summarized.toolCallIds.includes(id))
            : input.latestAnswer === "cursor" && sameWords(step.summarized, host)));
    // Compare against the latest step only: a foreign "Done." must not match an
    // older Cursor turn that happened to contain the same words.
    if (matchesStep(entry))
        return undefined;
    if (entry.unfinished) {
        // A stopped step: the host drops it when it holds nothing, so its history
        // still ends on the step before. Otherwise it keeps what it had read,
        // which can miss the last parts this provider emitted.
        if (entry.previous && matchesStep(entry.previous))
            return undefined;
        // A tool call this provider did not emit makes the turn someone else's.
        if (host.toolCallIds.length === 0 && !answeredElsewhere(entry, input.prompt, at)) {
            if (host.text && entry.text.startsWith(host.text))
                return undefined;
            if (host.textWithReasoning && entry.textWithReasoning.startsWith(host.textWithReasoning))
                return undefined;
        }
    }
    return "foreign-assistant";
}
/**
 * Short answers repeat ("Done."), so the same words can be another model's. Its
 * turn shows in a tool call this provider did not emit, or in a later request
 * than the step answered: the same text once more, or a different text. Hosts
 * also edit a message's reminders, so a different text counts only with more
 * requests than before. Any answer after the summary that replaced the step is
 * a later one. An imported step is the host's own, whichever model's tools it used.
 */
function answeredElsewhere(step, prompt, at) {
    if (!step.imported) {
        for (let i = at; i >= 0 && requestText(prompt[i]) === undefined; i--) {
            const message = prompt[i];
            if (message.role === "assistant" && message.content.some((part) => part.type === "tool-call"
                && !part.toolCallId.startsWith("cursor_") && !parseEarlyRowToolCallId(part.toolCallId)))
                return true;
        }
    }
    const answered = step.request;
    if (answered?.summarized && prompt.slice(0, at).some(isHostSummary))
        return true;
    // No request left before the answer: the host's summary took it.
    const request = answered && stepRequest(prompt, at);
    if (!answered || !request)
        return false;
    if (request.digest === answered.digest)
        return request.repeats > answered.repeats;
    return request.users > answered.users;
}
/** The visible content of one assistant message, as a step records it. */
function messageWords(message) {
    const toolCallIds = [];
    let text = "";
    let textWithReasoning = "";
    for (const part of message.content) {
        if (part.type === "tool-call")
            toolCallIds.push(part.toolCallId);
        if (part.type !== "text" && part.type !== "reasoning")
            continue;
        const normalized = normalizeText(part.text);
        textWithReasoning += normalized;
        if (part.type === "text")
            text += normalized;
    }
    return { toolCallIds, text: text.slice(0, MAX_TEXT_CHARS), textWithReasoning: textWithReasoning.slice(0, MAX_TEXT_CHARS) };
}
function sameWords(step, host) {
    // Same model: the host keeps our reasoning typed, so its text parts match our
    // text. After a model switch OpenCode 1.x replays that reasoning as text
    // parts in place, so the turn matches our reasoning and text in emission order.
    if (step.text && host.text === step.text)
        return true;
    return !!step.textWithReasoning && host.textWithReasoning === step.textWithReasoning;
}
