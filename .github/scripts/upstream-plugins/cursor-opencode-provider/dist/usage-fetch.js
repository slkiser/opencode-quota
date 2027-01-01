/**
 * Fetches a Cursor usage snapshot from Cursor's DashboardService (see
 * `usage-limits.ts`), completed by the dashboard's usage summary for an
 * account the service reports no plan usage for.
 */
import { decodeJwtPayload } from "./auth.js";
import { withAbortDeadline } from "./deadline.js";
import { trace } from "./debug.js";
import { CURSOR_WEBSITE_HOST } from "./shared.js";
import { unaryDashboard } from "./transport/connect.js";
import { applyUsageSummary, normalizeCursorUsage, reportsPlanUsage, spendWindowStart, summarizeUsageEvents, USAGE_SPEND_DAYS, } from "./usage-limits.js";
/** The dashboard's own source of an account's allowance, as CodexBar reads it. */
const USAGE_SUMMARY_PATH = "/api/usage-summary";
/** Like a DashboardService call's default deadline. */
const USAGE_SUMMARY_TIMEOUT_MS = 5_000;
/** A user id or JWT holds only these, so neither can break the header. */
const COOKIE_SAFE = /^[A-Za-z0-9._-]+$/;
/** CodexBar's page size for Cursor's usage events. */
const EVENTS_PAGE_SIZE = 1_000;
/** A paging bug must not loop for ever: 50 000 events in the window. */
const EVENTS_MAX_PAGES = 50;
/** One page carries up to a thousand events; the default unary deadline is for small answers. */
const EVENTS_TIMEOUT_MS = 30_000;
function record(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value : undefined;
}
/**
 * Every usage event of the window, or `undefined` when the pages do not add up
 * to Cursor's own count. The window's end is fixed before the first page, so
 * events arriving meanwhile cannot shift rows between pages; a row repeated at
 * a page boundary is recognised by its `usageEventId`.
 */
async function fetchUsageEvents(call, since, until) {
    const events = new Map();
    const anonymous = [];
    let expected;
    for (let page = 1; page <= EVENTS_MAX_PAGES; page++) {
        const response = await call({
            startDate: String(since),
            endDate: String(until),
            page,
            pageSize: EVENTS_PAGE_SIZE,
        });
        const rows = response.usageEventsDisplay ?? response.usage_events_display ?? [];
        if (!Array.isArray(rows))
            return undefined;
        const count = Number(response.totalUsageEventsCount ?? response.total_usage_events_count ?? 0);
        if (!Number.isInteger(count) || count < 0 || (expected !== undefined && count !== expected))
            return undefined;
        expected = count;
        for (const row of rows) {
            const event = record(row);
            if (!event)
                return undefined;
            const id = event.usageEventId ?? event.usage_event_id;
            if (typeof id === "string" && id !== "")
                events.set(id, event);
            else
                anonymous.push(event);
        }
        if (rows.length < EVENTS_PAGE_SIZE) {
            const all = [...events.values(), ...anonymous];
            return all.length === expected ? all : undefined;
        }
    }
    return undefined;
}
async function fetchUsageSpend(call, now) {
    const since = spendWindowStart(now);
    const events = await fetchUsageEvents(call, since, now);
    return events && summarizeUsageEvents(events, since, now, USAGE_SPEND_DAYS);
}
/**
 * Cursor's web session cookie for an access token, as CodexBar builds it from
 * Cursor's own app login: `WorkosCursorSessionToken=<user id>::<token>`, the
 * user id being what follows the last `|` of the token's `sub`. `undefined` for a
 * token without a usable one.
 */
export function cursorSessionCookie(token) {
    const sub = decodeJwtPayload(token)?.sub;
    if (typeof sub !== "string")
        return undefined;
    const userId = sub.slice(sub.lastIndexOf("|") + 1);
    if (!userId || !COOKIE_SAFE.test(userId) || !COOKIE_SAFE.test(token))
        return undefined;
    return `WorkosCursorSessionToken=${userId}%3A%3A${token}`;
}
/**
 * The account's team, as Cursor CLI's `/usage` reads it for an Enterprise
 * account: `GetMe`'s `teamId`, which Cursor CLI also stores as the login's team.
 * `undefined` without one (a personal account) or when the call fails. Only the
 * id is kept; the answer's other fields identify the user.
 */
async function fetchTeamId(call) {
    try {
        const me = await call();
        const raw = me.teamId ?? me.team_id;
        const id = typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : raw;
        return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? id : undefined;
    }
    catch {
        // Connect errors may include response text with account information.
        trace("usage summary team unavailable");
        return undefined;
    }
}
/**
 * The dashboard's `GET /api/usage-summary` for the token's account, or
 * `undefined` when it cannot be read: the summary only adds to the snapshot,
 * and a refusal says nothing about the token the DashboardService accepted.
 * It asks for the account's team (`fetchTeamId`), as the dashboard names its
 * selected team, so an account in several teams is not answered for another;
 * without one, the website answers for its default. Redirects are refused, so
 * the session cookie goes only to the website.
 */
async function fetchUsageSummary(token, options, getMe) {
    const cookie = cursorSessionCookie(token);
    if (!cookie) {
        trace("usage summary skipped: the token names no user");
        return undefined;
    }
    try {
        const site = new URL(options.websiteBaseURL ?? `https://${CURSOR_WEBSITE_HOST}`);
        // The website receives the session cookie. Allow local HTTP test servers only.
        const localHttp = site.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(site.hostname);
        if (site.username || site.password || (site.protocol !== "https:" && !localHttp)) {
            trace("usage summary skipped: invalid website origin");
            return undefined;
        }
        const url = new URL(USAGE_SUMMARY_PATH, site.origin);
        const teamId = await fetchTeamId(getMe);
        if (teamId !== undefined)
            url.searchParams.set("teamId", String(teamId));
        const timeoutMs = options.timeoutMs ?? USAGE_SUMMARY_TIMEOUT_MS;
        return await withAbortDeadline(timeoutMs, () => new Error(`timed out after ${timeoutMs}ms`), async (signal) => {
            const response = await fetch(url, { headers: { accept: "application/json", cookie }, redirect: "error", signal });
            if (!response.ok) {
                trace(`usage summary unavailable: HTTP ${response.status}`);
                await response.body?.cancel();
                return undefined;
            }
            return record(await response.json());
        });
    }
    catch {
        // URL, fetch and JSON errors can quote the input or response.
        trace("usage summary unavailable: invalid website, request or response");
        return undefined;
    }
}
/**
 * Reads the three calls in parallel. The usage call decides success; a failed
 * plan call drops only the plan fields, and failed or incomplete events only
 * the spend. When the usage call fails, the others are cancelled and settled
 * before the failure is reported, so no event page is requested after it.
 * Usage without plan usage (an Enterprise member's) is completed by the
 * dashboard's usage summary for the account's team, read meanwhile; without
 * the summary it stays as the service reported it.
 */
export async function fetchCursorUsage(token, options = {}) {
    const now = (options.now ?? Date.now)();
    const siblings = new AbortController();
    const call = (method, body, timeoutMs = options.timeoutMs) => unaryDashboard(method, token, {
        ...(options.apiBaseURL ? { apiBaseURL: options.apiBaseURL } : {}),
        ...(timeoutMs ? { timeoutMs } : {}),
        signal: siblings.signal,
    }, body);
    const pending = call("GetCurrentPeriodUsage");
    const planned = call("GetPlanInfo").catch(() => undefined);
    const spent = fetchUsageSpend((body) => call("GetFilteredUsageEvents", body, options.timeoutMs ?? EVENTS_TIMEOUT_MS), now)
        .catch(() => undefined);
    let usage;
    try {
        usage = await pending;
    }
    catch (error) {
        // Nothing uses the plan or the events without the usage.
        siblings.abort();
        await Promise.all([planned, spent]);
        throw error;
    }
    const summarized = reportsPlanUsage(usage) ? undefined : fetchUsageSummary(token, options, () => call("GetMe"));
    const [planInfo, spend, summary] = await Promise.all([planned, spent, summarized]);
    const normalized = normalizeCursorUsage(usage, planInfo, now);
    const snapshot = summary ? applyUsageSummary(normalized, summary) : normalized;
    return spend ? { ...snapshot, spend } : snapshot;
}
