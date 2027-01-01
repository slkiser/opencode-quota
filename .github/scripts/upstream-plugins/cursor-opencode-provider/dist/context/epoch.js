/**
 * Context Epoch — V2-style immutable system baseline + chronological updates.
 *
 * Mirrors OpenCode research CONTEXT.md:
 * - One Baseline System Context per conversation_id (provider-cache prefix)
 * - Later Context Source changes → Mid-Conversation System Message on the
 *   user turn; the baseline itself never changes within the epoch
 * - Epoch ends on conversation remint (compaction / post-compaction rebase)
 * - A provisional baseline (a compaction's history-import Run, built from the
 *   compaction call's prompt) is replaced once, by the conversation's first
 *   ordinary Run, instead of resending the agent's prompt as an update
 *
 * The baseline reaches Cursor as the frozen system-instructions rule in
 * RequestContext (`systemInstructionsRule`), on every Run. `seedSystemPrompt`
 * marks the Runs that start a conversation; it is not sent as a `system`
 * message, which Cursor does not follow.
 */
import { createHash } from "node:crypto";
import { trace } from "../debug.js";
export const MAX_CONTEXT_EPOCHS = 256;
const byConversationId = new Map();
/** Provisional baselines restored from a snapshot, before their epoch exists again. */
const provisionalRestored = new Set();
/**
 * Live A/B only: skip the chronological recovery reminder so cache/behavior can
 * be compared with and without it. Not an operator setting.
 * `CURSOR_PROVIDER_AB_OMIT_RECOVERY_REMINDER=1` or the test setter.
 */
let omitRecoveryReminderForAb = false;
function shouldOmitRecoveryReminder() {
    if (omitRecoveryReminderForAb)
        return true;
    const env = process.env.CURSOR_PROVIDER_AB_OMIT_RECOVERY_REMINDER;
    return env === "1" || env === "true";
}
/** Test / live A/B: omit the restart recovery reminder on the next admits. */
export function setOmitRecoveryReminderForAbForTests(omit) {
    omitRecoveryReminderForAb = omit;
}
function sha(text) {
    return createHash("sha256").update(text).digest("hex");
}
function joinSections(parts) {
    return parts.map((part) => part?.trim()).filter((part) => !!part).join("\n\n");
}
function snapshotOf(input) {
    return {
        hostSystemHash: sha(input.hostSystem?.trim() || ""),
        guidanceHash: sha(input.guidance?.trim() || ""),
        hostAgent: input.hostAgent?.trim() || "",
        workspaceRoot: input.workspaceRoot,
    };
}
/** No host/guidance/agent admitted yet; workspace matches RequestContext at recovery. */
function unrecoveredSourceSnapshot(workspaceRoot) {
    return {
        hostSystemHash: sha(""),
        guidanceHash: sha(""),
        hostAgent: "",
        workspaceRoot,
    };
}
function sameSourceSnapshot(a, b) {
    return a.hostSystemHash === b.hostSystemHash
        && a.guidanceHash === b.guidanceHash
        && a.hostAgent === b.hostAgent
        && a.workspaceRoot === b.workspaceRoot;
}
function buildBaseline(input) {
    // Durable System Context only. Mode/kickoff one-shots stay chronological.
    return joinSections([input.hostSystem, input.guidance]);
}
function wrapReminder(body) {
    const trimmed = body.trim();
    if (!trimmed)
        return "";
    if (trimmed.startsWith("<system_reminder>"))
        return trimmed;
    return `<system_reminder>\n${trimmed}\n</system_reminder>`;
}
function renderSourceUpdates(previous, next, live) {
    const parts = [];
    if (next.hostAgent && previous.hostAgent !== next.hostAgent) {
        parts.push(wrapReminder(`Host primary agent is now ${JSON.stringify(next.hostAgent)}. ` +
            "Follow this agent's instructions and tool permissions for the rest of the turn. " +
            "This is a chronological context update; the original system baseline is unchanged."));
    }
    if (live.hostSystem?.trim() && previous.hostSystemHash !== next.hostSystemHash) {
        parts.push(wrapReminder("Host system instructions were updated for this session. Effective instructions:\n\n" +
            live.hostSystem.trim()));
    }
    if (live.guidance?.trim() && previous.guidanceHash !== next.guidanceHash) {
        parts.push(wrapReminder("OpenCode interaction guidance was updated for this session:\n\n" + live.guidance.trim()));
    }
    if (previous.workspaceRoot !== next.workspaceRoot && next.workspaceRoot) {
        parts.push(wrapReminder(`Workspace root is now ${JSON.stringify(next.workspaceRoot)}. ` +
            "Resolve workspace paths against exactly this root; never invent an absolute prefix."));
    }
    return parts.filter(Boolean);
}
function touch(epoch) {
    byConversationId.delete(epoch.conversationId);
    byConversationId.set(epoch.conversationId, epoch);
    while (byConversationId.size > MAX_CONTEXT_EPOCHS) {
        const oldest = byConversationId.keys().next().value;
        if (!oldest)
            break;
        byConversationId.delete(oldest);
    }
}
function combineMessages(parts) {
    const text = parts.map((part) => part.trim()).filter(Boolean).join("\n\n");
    return text || undefined;
}
/**
 * Admit System Context at a Safe Provider-Turn Boundary.
 *
 * - First seed: freeze baseline, return it as seedSystemPrompt; one-shots → mid.
 * - Checkpoint turn: never returns seedSystemPrompt; source diffs + one-shots → mid.
 * - Reseed same epoch: return frozen baseline bytes (not live host text).
 * - Recovered: restore the persisted rule and reassert live context once on the
 *   user turn. A legacy checkpoint without a rule has no original bytes.
 */
export function admitContextEpoch(input) {
    const conversationId = input.conversationId;
    const nextSnap = snapshotOf(input);
    const oneShots = (input.oneShotReminders ?? []).map((part) => part.trim()).filter(Boolean);
    const existing = byConversationId.get(conversationId);
    if (!input.provisional && (existing?.provisional || (!existing && provisionalRestored.has(conversationId)))) {
        // The first ordinary Run of an imported conversation: its sources become
        // the baseline. The import turn's reply was discarded and the summary
        // rewrote the conversation, so Cursor's prompt prefix changes only here.
        provisionalRestored.delete(conversationId);
        const baselineSystemPrompt = buildBaseline(input);
        const epoch = {
            conversationId,
            baselineSystemPrompt,
            baselineHash: sha(baselineSystemPrompt),
            recovered: false,
            baselineSnapshot: nextSnap,
            snapshot: nextSnap,
        };
        touch(epoch);
        trace(`context epoch: replaced provisional baseline conversationId=${conversationId} ` +
            `baselineLen=${baselineSystemPrompt.length} oneShots=${oneShots.length}`);
        return {
            action: "initialize",
            ...(!input.hasCheckpoint && baselineSystemPrompt ? { seedSystemPrompt: baselineSystemPrompt } : {}),
            midConversationMessage: combineMessages(oneShots),
            epoch,
        };
    }
    if (!existing) {
        if (input.hasCheckpoint) {
            // Restart / soft-evict recovery: keep the original rule and reassert the
            // live instructions chronologically without changing the cache prefix.
            const baselineSystemPrompt = input.recoveredBaseline ?? "";
            // Recovery cannot split the persisted rule into host/guidance hashes, so
            // the frozen observation is "nothing chronological yet"; live sources are
            // recorded on `snapshot` after the one-shot recovery reminder.
            const baselineSnapshot = unrecoveredSourceSnapshot(nextSnap.workspaceRoot);
            const epoch = {
                conversationId,
                baselineSystemPrompt,
                baselineHash: baselineSystemPrompt ? sha(baselineSystemPrompt) : "",
                recovered: true,
                baselineSnapshot,
                snapshot: nextSnap,
            };
            touch(epoch);
            // The persisted rule is the original prefix, not necessarily the current
            // host instructions. Reconcile live context once before recording its
            // snapshot; otherwise a changed prompt is silently treated as admitted.
            // Even equality with the original baseline needs an update: the last
            // checkpoint may contain an intervening mode/instruction change.
            const liveBaseline = buildBaseline(input);
            const omitReminder = shouldOmitRecoveryReminder();
            const recoveryUpdate = !omitReminder && baselineSystemPrompt && liveBaseline
                ? wrapReminder("Current host system instructions after session recovery:\n\n" + liveBaseline)
                : "";
            const midConversationMessage = combineMessages([recoveryUpdate, ...oneShots]);
            trace(`context epoch: recovered conversationId=${conversationId} ` +
                `oneShots=${oneShots.length}` +
                (omitReminder ? " omitRecoveryReminder=1" : ""));
            return { action: "recovered", midConversationMessage, epoch };
        }
        const baselineSystemPrompt = buildBaseline(input);
        const baselineHash = sha(baselineSystemPrompt);
        const epoch = {
            conversationId,
            baselineSystemPrompt,
            baselineHash,
            recovered: false,
            ...(input.provisional ? { provisional: true } : {}),
            baselineSnapshot: nextSnap,
            snapshot: nextSnap,
        };
        touch(epoch);
        trace(`context epoch: initialize${input.provisional ? " provisional" : ""} conversationId=${conversationId} ` +
            `baselineHash=${baselineHash.slice(0, 16)} baselineLen=${baselineSystemPrompt.length} ` +
            `oneShots=${oneShots.length}`);
        return {
            action: "initialize",
            seedSystemPrompt: baselineSystemPrompt || undefined,
            midConversationMessage: combineMessages(oneShots),
            epoch,
        };
    }
    // Optional sources may be unavailable on a turn. Absence is not an explicit
    // deletion signal: carrying the prior observation avoids synthetic context
    // churn and preserves the warm prefix.
    const observedSnap = {
        hostSystemHash: input.hostSystem?.trim()
            ? nextSnap.hostSystemHash
            : existing.snapshot.hostSystemHash,
        guidanceHash: input.guidance?.trim()
            ? nextSnap.guidanceHash
            : existing.snapshot.guidanceHash,
        hostAgent: input.hostAgent?.trim()
            ? nextSnap.hostAgent
            : existing.snapshot.hostAgent,
        workspaceRoot: nextSnap.workspaceRoot || existing.snapshot.workspaceRoot,
    };
    const updates = renderSourceUpdates(existing.snapshot, observedSnap, input);
    const changedSources = [
        existing.snapshot.hostSystemHash !== observedSnap.hostSystemHash ? "hostSystem" : "",
        existing.snapshot.guidanceHash !== observedSnap.guidanceHash ? "guidance" : "",
        existing.snapshot.hostAgent !== observedSnap.hostAgent ? "hostAgent" : "",
        existing.snapshot.workspaceRoot !== observedSnap.workspaceRoot ? "workspaceRoot" : "",
    ].filter(Boolean);
    const changed = changedSources.length > 0;
    if (changed) {
        existing.snapshot = observedSnap;
    }
    touch(existing);
    if (input.hasCheckpoint) {
        const midConversationMessage = combineMessages([...updates, ...oneShots]);
        if (changed || oneShots.length) {
            trace(`context epoch: ${changed ? "updated" : "unchanged"} conversationId=${conversationId} ` +
                `checkpoint=1 updates=${updates.length} oneShots=${oneShots.length}` +
                (changedSources.length ? ` changed=[${changedSources.join(",")}]` : ""));
        }
        return {
            action: changed ? "updated" : "unchanged",
            midConversationMessage,
            epoch: existing,
        };
    }
    // Recovered epochs have no original baseline bytes. A later seed Run must
    // not freeze live host text as if it were the prefix Cursor already holds.
    if (existing.recovered && !existing.baselineSystemPrompt) {
        const midConversationMessage = combineMessages([...updates, ...oneShots]);
        trace(`context epoch: recovered-hold conversationId=${conversationId} ` +
            `checkpoint=0 updates=${updates.length} oneShots=${oneShots.length} seed=omitted`);
        return {
            action: changed ? "updated" : "recovered",
            midConversationMessage,
            epoch: existing,
        };
    }
    const midConversationMessage = combineMessages([...updates, ...oneShots]);
    if (changed) {
        trace(`context epoch: updated conversationId=${conversationId} checkpoint=0 ` +
            `updates=${updates.length} seed=frozen-baseline`);
    }
    return {
        action: changed ? "updated" : "unchanged",
        seedSystemPrompt: existing.baselineSystemPrompt || undefined,
        midConversationMessage,
        epoch: existing,
    };
}
/** Preview changed host instructions without admitting them on the session's behalf. */
export function previewHostUpdates(input) {
    const live = { ...input, hasCheckpoint: true };
    // After restart the checkpoint may hold changes since the frozen rule.
    const prior = byConversationId.get(input.conversationId)?.snapshot
        ?? unrecoveredSourceSnapshot(input.workspaceRoot);
    return renderSourceUpdates(prior, snapshotOf(live), live);
}
export function getContextEpoch(conversationId) {
    const epoch = byConversationId.get(conversationId);
    if (!epoch)
        return undefined;
    touch(epoch);
    return epoch;
}
/**
 * An in-place `summarize_action` replaces the checkpoint that held chronological
 * context updates. Reset the admitted source observation to the frozen baseline
 * so the next turn re-sends only what still differs from that baseline. No-op
 * when nothing beyond the freeze was admitted, or the epoch is still provisional.
 */
export function reopenContextAdmissionAfterSummary(conversationId) {
    if (!conversationId)
        return;
    const epoch = byConversationId.get(conversationId);
    if (!epoch || epoch.provisional)
        return;
    if (sameSourceSnapshot(epoch.snapshot, epoch.baselineSnapshot))
        return;
    epoch.snapshot = { ...epoch.baselineSnapshot };
    touch(epoch);
    trace(`context epoch: reopen after summary conversationId=${conversationId}`);
}
/** Whether `conversationId`'s baseline is still a history import's, to be replaced. */
export function isProvisionalContextEpoch(conversationId) {
    return byConversationId.get(conversationId)?.provisional === true || provisionalRestored.has(conversationId);
}
/** A snapshot restored a provisional baseline: the next ordinary Run replaces it. */
export function markProvisionalContextEpoch(conversationId) {
    if (!conversationId)
        return;
    const epoch = byConversationId.get(conversationId);
    if (epoch) {
        epoch.provisional = true;
        return;
    }
    provisionalRestored.delete(conversationId);
    provisionalRestored.add(conversationId);
    while (provisionalRestored.size > MAX_CONTEXT_EPOCHS) {
        const oldest = provisionalRestored.values().next().value;
        if (!oldest)
            break;
        provisionalRestored.delete(oldest);
    }
}
/** Drop epoch state (compaction remint / binding clear). */
export function clearContextEpoch(conversationId) {
    if (!conversationId)
        return;
    provisionalRestored.delete(conversationId);
    if (byConversationId.delete(conversationId)) {
        trace(`context epoch: cleared conversationId=${conversationId}`);
    }
}
/**
 * Compaction remints conversation_id. RequestContext workspace base transfers;
 * System Context baseline does not — the destination starts a fresh epoch.
 */
export function endContextEpoch(previousConversationId, nextConversationId) {
    clearContextEpoch(previousConversationId);
    if (nextConversationId)
        clearContextEpoch(nextConversationId);
}
export function resetContextEpochsForTests() {
    byConversationId.clear();
    provisionalRestored.clear();
    omitRecoveryReminderForAb = false;
}
/** Append a mid-conversation message after user text (V2: user precedes update). */
export function appendMidConversationMessage(userText, midConversationMessage) {
    if (!midConversationMessage?.trim())
        return userText;
    if (!userText.trim())
        return midConversationMessage.trim();
    if (userText.includes(midConversationMessage.trim()))
        return userText;
    return `${userText}\n\n${midConversationMessage.trim()}`;
}
