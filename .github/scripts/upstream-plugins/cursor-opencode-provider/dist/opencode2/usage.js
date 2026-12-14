/**
 * Serves the Cursor account's usage through the `cursor.usage` RPC.
 *
 * Every Location's setup registers its own handler and watch over the shared
 * cache (`usage-cache.ts`), so a fetch by any session, Location or process
 * reaches every client through `changed`. Like Cursor IDE, nothing refreshes
 * while no client is watching: a turn end refreshes only after a client read
 * within the last ten minutes, and only for a session on a Cursor model.
 */
import { CursorAuthError, isRejectedCredentialError } from "../errors.js";
import { errorMessage, trace } from "../debug.js";
import { cursorApiBaseURL } from "../plugin-core.js";
import { CURSOR_PROVIDER_ID } from "../shared.js";
import { readUsage, usageAccountKey, UsageAccountChangedError, isUsageAccountChanged, USAGE_FRESH_MS, USAGE_REFRESH_MS, watchUsage, } from "../usage-cache.js";
import { fetchCursorUsage } from "../usage-fetch.js";
import { requireCursorAccessToken } from "./integration.js";
import { cursorUsageRpc } from "./usage-rpc.js";
const CONSUMER_WINDOW_MS = 10 * 60_000;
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
    const emit = (state) => {
        if (disposed || !registration)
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
        }, { ...(options.cacheRoot ? { cacheRoot: options.cacheRoot } : {}), now });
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
                ...(options.cacheRoot ? { cacheRoot: options.cacheRoot } : {}),
                fetch: async (current) => {
                    try {
                        return await fetchCursorUsage(current, { apiBaseURL: cursorApiBaseURL(), now });
                    }
                    catch (error) {
                        // A rejected token is renewed once, like a Run's (`callCredential`).
                        if (!isRejectedCredentialError(error))
                            throw error;
                        const renewed = await requireCursorAccessToken(ctx.integration, { forceRefresh: true });
                        // The active login may now be another account, whose usage is not this one's.
                        if (usageAccountKey(renewed).key !== usageAccountKey(current).key)
                            throw new UsageAccountChangedError();
                        return fetchCursorUsage(renewed, { apiBaseURL: cursorApiBaseURL(), now });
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
    registration = await rpc.register(cursorUsageRpc, {
        get: async (input) => {
            lastReadAt = now();
            const refresh = input?.refresh === true;
            return read(refresh ? USAGE_FRESH_MS : USAGE_REFRESH_MS, refresh);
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
                emit(await read(USAGE_FRESH_MS));
            })
                .catch((error) => trace(`opencode2 usage: turn-end refresh failed: ${errorMessage(error)}`));
        },
        credentialChanged: () => {
            if (!watched())
                return;
            void read(USAGE_REFRESH_MS)
                .then(emit)
                .catch((error) => trace(`opencode2 usage: account refresh failed: ${errorMessage(error)}`));
        },
        dispose: async () => {
            disposed = true;
            unfollow();
            await registration?.dispose();
        },
    };
}
