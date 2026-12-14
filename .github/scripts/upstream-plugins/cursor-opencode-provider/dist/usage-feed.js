/**
 * The usage state an OpenCode 2.x client shows, read from the server plugin's
 * `cursor.usage` RPC: the TUI entry and the desktop entry share it. Reactive
 * through the host's own `solid-js`; the server's shared cache keeps every
 * client on one fetch.
 */
import { createSignal } from "solid-js";
/** The server refreshes a watched snapshot after five minutes (`USAGE_REFRESH_MS`). */
export const USAGE_POLL_MS = 5 * 60_000;
/** Relative reset times and the pace move with the clock. */
export const USAGE_CLOCK_MS = 30_000;
/**
 * A client can start before the server plugin registers `cursor.usage` (the
 * call then fails), so first answers are retried with a growing delay.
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
 * Reads now, then every `USAGE_POLL_MS` while `enabled`, and follows the
 * `changed` event once the RPC answered (before the server registers it, the
 * client's event stream can end for good). `client` is read on every call: a
 * new client object (the desktop app's server restarted) is subscribed again.
 */
export function createUsageFeed(client, enabled) {
    const [state, setState] = createSignal({ snapshot: null });
    const [reached, setReached] = createSignal(false);
    const [now, setNow] = createSignal(Date.now());
    let loading = false;
    let loadedAt = Number.NEGATIVE_INFINITY;
    let retryDelay = FIRST_RETRY_MS;
    let retry;
    let subscribed;
    let disposed = false;
    const apply = (value) => {
        const next = usageState(value);
        if (!next)
            return false;
        setState(next);
        setReached(true);
        return true;
    };
    const subscribe = (current) => {
        if (disposed || subscribed?.client === current)
            return;
        subscribed?.stop();
        subscribed = { client: current, stop: current.events.on("changed", (event) => { apply(event.data); }) };
    };
    const scheduleRetry = () => {
        if (retry || disposed || reached())
            return;
        retry = setTimeout(() => {
            retry = undefined;
            load();
        }, retryDelay);
        retry.unref?.();
        retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
    };
    const load = (refresh = false) => {
        if (loading || disposed || !enabled())
            return;
        loading = true;
        loadedAt = Date.now();
        const current = client();
        void current.get(refresh ? { refresh: true } : {})
            .then((value) => {
            if (disposed || !apply(value))
                return;
            retryDelay = FIRST_RETRY_MS;
            subscribe(current);
        })
            .catch((error) => {
            if (disposed)
                return;
            if (reached())
                setState({ ...state(), error: errorText(error) });
        })
            .finally(() => {
            loading = false;
            scheduleRetry();
        });
    };
    const clock = setInterval(() => {
        if (!enabled())
            return;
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
        resume: () => {
            setNow(Date.now());
            load();
        },
        dispose: () => {
            disposed = true;
            clearInterval(clock);
            if (retry)
                clearTimeout(retry);
            subscribed?.stop();
            subscribed = undefined;
        },
    };
}
