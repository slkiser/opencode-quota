/**
 * The usage state the OpenCode 2.x TUI shows, read from the server plugin's
 * `cursor.usage` RPC. Reactive through the host's own `solid-js`; the server's
 * shared cache keeps every client on one fetch.
 */
import { createSignal } from "solid-js";
/** The server refreshes a watched snapshot after five minutes (`USAGE_REFRESH_MS`). */
export const USAGE_POLL_MS = 5 * 60_000;
/** Relative reset times and the pace move with the clock. */
export const USAGE_CLOCK_MS = 30_000;
/**
 * A client can start or reconnect before the server plugin registers
 * `cursor.usage` (the call then fails), so a failed read is retried with a
 * growing delay.
 */
const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;
function usageState(value) {
    if (!value || typeof value !== "object" || !("snapshot" in value))
        return undefined;
    return value;
}
/** The client rejects with an `Error` or a plain `{ type, message }` RPC failure. */
function errorText(error) {
    const message = error?.message;
    return typeof message === "string" ? message : String(error);
}
/**
 * Reads now, then every `USAGE_POLL_MS`; the caller passes on the `changed`
 * event and reconnects. While the display is off the server answers without
 * fetching, and the event or a poll reports when it is on again. `onAnswer`
 * runs for every state the server reports, never for a failed call.
 */
export function createUsageFeed(client, onAnswer) {
    const [state, setState] = createSignal({ snapshot: null });
    const [reached, setReached] = createSignal(false);
    const [now, setNow] = createSignal(Date.now());
    let loading = false;
    let loadedAt = Number.NEGATIVE_INFINITY;
    let retryDelay = FIRST_RETRY_MS;
    let retry;
    /** Bumped by the switch and by each change, so an answer they overtook cannot undo them. */
    let generation = 0;
    /** Bumped by the switch alone. */
    let flips = 0;
    let disposed = false;
    const apply = (value, fromSwitch = false) => {
        const next = usageState(value);
        if (!next)
            return false;
        setState(next);
        setReached(true);
        onAnswer(next, fromSwitch);
        return true;
    };
    const clearRetry = () => {
        if (retry)
            clearTimeout(retry);
        retry = undefined;
        retryDelay = FIRST_RETRY_MS;
    };
    const answered = (value, fromSwitch = false) => {
        if (disposed || !apply(value, fromSwitch))
            return false;
        clearRetry();
        return true;
    };
    const failed = (error) => {
        if (disposed)
            return;
        if (reached())
            setState({ ...state(), error: errorText(error) });
    };
    const scheduleRetry = () => {
        if (retry || disposed)
            return;
        retry = setTimeout(() => {
            retry = undefined;
            load();
        }, retryDelay);
        retry.unref?.();
        retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
    };
    const load = (refresh = false) => {
        if (loading || disposed)
            return;
        loading = true;
        loadedAt = Date.now();
        const current = generation;
        let settled = false;
        void client.get(refresh ? { refresh: true } : {})
            .then((value) => { settled = current === generation ? answered(value) : reached(); })
            .catch((error) => {
            if (current === generation)
                failed(error);
            else
                settled = reached();
        })
            .finally(() => {
            loading = false;
            if (!settled)
                scheduleRetry();
        });
    };
    const clock = setInterval(() => {
        setNow(Date.now());
        if (Date.now() - loadedAt >= USAGE_POLL_MS)
            load();
    }, USAGE_CLOCK_MS);
    clock.unref?.();
    load();
    return {
        state,
        reached,
        now,
        load,
        reconnected: () => {
            clearRetry();
            load();
        },
        changed: (data) => {
            if (disposed || !usageState(data))
                return;
            // First: applying it can send the switch, whose answer is newer.
            generation++;
            apply(data);
        },
        setEnabled: (enabled, options) => {
            const current = ++generation;
            const flip = ++flips;
            // A later flip of the switch decides; this one's answer or failure is old.
            void client.setEnabled(options?.ifUnset ? { enabled, ifUnset: true } : { enabled })
                .then((value) => {
                if (disposed || flip !== flips)
                    return;
                if (current === generation) {
                    answered(value, true);
                    return;
                }
                // A change is newer than this answer, which still says that the server took the switch.
                const taken = usageState(value);
                if (taken)
                    onAnswer(taken, true);
            })
                .catch((error) => { if (flip === flips)
                failed(error); });
        },
        dispose: () => {
            disposed = true;
            clearInterval(clock);
            clearRetry();
        },
    };
}
