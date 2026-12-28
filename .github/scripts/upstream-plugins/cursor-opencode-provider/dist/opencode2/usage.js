/**
 * Serves the Cursor account's usage through the `cursor.usage` RPC.
 *
 * Every Location's setup registers its own handler and watch over the shared
 * cache (`usage-cache.ts`), so a fetch by any session, Location or process
 * reaches every client through `changed`. Like Cursor IDE, nothing refreshes
 * while no client is watching: a turn end refreshes only after a client read
 * within the last ten minutes, and only for a session on a Cursor model.
 * While the display is off (`usage-ui.ts`) it reads no login and fetches nothing.
 */
import { CursorAuthError, isRejectedCredentialError } from "../errors.js";
import { errorMessage, trace } from "../debug.js";
import { cursorApiBaseURL, cursorWebsiteURL } from "../plugin-core.js";
import { CURSOR_PROVIDER_ID } from "../shared.js";
import { readUsage, usageAccountKey, UsageAccountChangedError, isUsageAccountChanged, USAGE_FRESH_MS, USAGE_REFRESH_MS, watchUsage, watchUsageDirectory, } from "../usage-cache.js";
import { fetchCursorUsage } from "../usage-fetch.js";
import { setUsageUiEnabled, usageUiEnabled } from "../usage-ui.js";
import { requireCursorAccessToken } from "./integration.js";
import { cursorUsageRpc } from "./usage-rpc.js";
const CONSUMER_WINDOW_MS = 10 * 60_000;
/** Read per fetch, like the login's: the environment names the hosts. */
function endpoints() {
    return { apiBaseURL: cursorApiBaseURL(), websiteBaseURL: cursorWebsiteURL() };
}
export async function registerCursorUsage(ctx, options = {}) {
    const rpc = ctx.rpc;
    if (!rpc)
        return undefined;
    const now = options.now ?? Date.now;
    let disposed = false;
    let lastReadAt = Number.NEGATIVE_INFINITY;
    let watching;
    /** Bumped whenever the followed account changes; a read that ends after a bump is stale. */
    let generation = 0;
    let registration;
    const files = options.cacheRoot ? { cacheRoot: options.cacheRoot } : {};
    /** The display switch as clients last heard it. */
    let enabled = true;
    let stopSwitch;
    const emit = (state) => {
        // While the display is off, usage read or stored meanwhile would turn it back on.
        if (disposed || !registration || (!enabled && !state.disabled))
            return;
        void registration.events.emit("changed", { ...state }).catch((error) => {
            trace(`opencode2 usage: changed event failed: ${errorMessage(error)}`);
        });
    };
    /** Follows the active account: one watch, replaced when the token's account changes. */
    const follow = (token) => {
        const { key } = usageAccountKey(token);
        if (disposed || watching?.key === key)
            return;
        unfollow();
        // A report the previous account's watch delivers after this is dropped.
        const stop = watchUsage(token, (state) => {
            if (watching?.stop === stop)
                emit(state);
        }, { ...files, now });
        watching = { key, stop };
    };
    const unfollow = () => {
        watching?.stop();
        watching = undefined;
        generation++;
    };
    /**
     * The active account's usage. A read the login switch overtook (its fetch's
     * renewal found another account, or another read followed one meanwhile) is
     * read again for the current account; `restarted`: once already.
     */
    const read = async (maxAgeMs, ignoreBackoff = false, restarted = false) => {
        let token;
        try {
            token = await requireCursorAccessToken(ctx.integration);
        }
        catch (error) {
            if (error instanceof CursorAuthError && error.code === "no_credential") {
                // No account: another process's writes to the last one's usage are not news.
                unfollow();
                return { snapshot: null, error: "Connect Cursor to see its usage" };
            }
            return { snapshot: null, error: errorMessage(error) };
        }
        follow(token);
        const account = generation;
        let state;
        try {
            state = await readUsage(token, {
                maxAgeMs,
                ignoreBackoff,
                now,
                ...files,
                fetch: async (current) => {
                    try {
                        return await fetchCursorUsage(current, { ...endpoints(), now });
                    }
                    catch (error) {
                        // A rejected token is renewed once, like a Run's (`callCredential`).
                        if (!isRejectedCredentialError(error))
                            throw error;
                        const renewed = await requireCursorAccessToken(ctx.integration, { forceRefresh: true });
                        // The active login may now be another account, whose usage is not this one's.
                        if (usageAccountKey(renewed).key !== usageAccountKey(current).key)
                            throw new UsageAccountChangedError();
                        return fetchCursorUsage(renewed, { ...endpoints(), now });
                    }
                },
            });
        }
        catch (error) {
            if (!isUsageAccountChanged(error) || restarted || disposed)
                throw error;
            return read(maxAgeMs, ignoreBackoff, true);
        }
        // A disposed service reads nothing more; nobody receives its answer.
        if (generation === account || disposed)
            return state;
        if (restarted)
            throw new UsageAccountChangedError();
        return read(maxAgeMs, ignoreBackoff, true);
    };
    const off = () => {
        enabled = false;
        return { snapshot: null, disabled: true };
    };
    /** The usage clients get: `disabled` while the display is off. */
    const serve = async (maxAgeMs, ignoreBackoff = false) => {
        // Another Location or process can turn the display off or on.
        if (!disposed)
            stopSwitch ??= watchUsageDirectory(followSwitch, files);
        if (!(await usageUiEnabled(files)))
            return off();
        enabled = true;
        const state = await read(maxAgeMs, ignoreBackoff);
        return await usageUiEnabled(files) ? state : off();
    };
    const followSwitch = async () => {
        if (await usageUiEnabled(files) === enabled)
            return;
        // Not awaited: a fetch must not hold back the directory's other listeners.
        void serve(USAGE_REFRESH_MS)
            .then(emit)
            .catch((error) => trace(`opencode2 usage: display switch failed: ${errorMessage(error)}`));
    };
    registration = await rpc.register(cursorUsageRpc, {
        get: async (input) => {
            lastReadAt = now();
            const refresh = input?.refresh === true;
            return serve(refresh ? USAGE_FRESH_MS : USAGE_REFRESH_MS, refresh);
        },
        setEnabled: async (input) => {
            lastReadAt = now();
            const written = await setUsageUiEnabled(input.enabled, { ...files, ...(input.ifUnset ? { ifUnset: true } : {}) });
            const state = await serve(USAGE_REFRESH_MS);
            if (written)
                emit(state);
            return state;
        },
    });
    const watched = () => !disposed && now() - lastReadAt <= CONSUMER_WINDOW_MS;
    return {
        executionEnded: (sessionID) => {
            if (!watched())
                return;
            void ctx.session.get({ sessionID })
                .then(async (info) => {
                if (info.model?.providerID !== CURSOR_PROVIDER_ID)
                    return;
                emit(await serve(USAGE_FRESH_MS));
            })
                .catch((error) => trace(`opencode2 usage: turn-end refresh failed: ${errorMessage(error)}`));
        },
        credentialChanged: () => {
            if (!watched())
                return;
            void serve(USAGE_REFRESH_MS)
                .then(emit)
                .catch((error) => trace(`opencode2 usage: account refresh failed: ${errorMessage(error)}`));
        },
        dispose: async () => {
            disposed = true;
            unfollow();
            stopSwitch?.();
            await registration?.dispose();
        },
    };
}
