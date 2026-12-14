/**
 * OpenCode 2 evaluates a fresh copy of this package for each Location and again
 * on every plugin reload (upstream v2.5.1 `packages/plugin/src/source.bun.ts`
 * `prepareSource` evicts the whole local import graph before loading it), and
 * a copy's Runs outlive the reload that replaced it. A Run belongs to the copy
 * that opened it. A copy that must own the session's conversation (a
 * compaction) asks the others to save and close their Runs for it; checkpoints
 * then reach it through the session snapshot.
 */
const LISTENERS = Symbol.for("cursor-opencode-provider.run-handoff-listeners.v1");
const globals = globalThis;
const listeners = globals[LISTENERS] ??= new Map();
/** Register this copy's hand-off under its copy id. A copy keeps answering after the host stops calling it. */
export function onRunHandoff(copyId, listener) {
    listeners.set(copyId, listener);
    return () => {
        if (listeners.get(copyId) === listener)
            listeners.delete(copyId);
    };
}
/** Ask every other copy to release its Runs for this OpenCode session. */
export async function requestRunHandoff(copyId, openCodeSessionId) {
    const results = await Promise.allSettled([...listeners]
        .filter(([id]) => id !== copyId)
        .map(([, listener]) => listener(openCodeSessionId)));
    const total = { released: 0, busy: false, unfinished: false };
    for (const result of results) {
        if (result.status === "rejected") {
            total.busy = true;
            continue;
        }
        total.released += result.value.released;
        total.busy ||= result.value.busy;
        total.unfinished ||= result.value.unfinished;
    }
    return total;
}
