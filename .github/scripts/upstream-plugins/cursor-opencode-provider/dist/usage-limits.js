/**
 * Cursor plan usage, read the way Cursor IDE's usage view reads it: the
 * `DashboardService` calls `GetCurrentPeriodUsage` and `GetPlanInfo` on
 * `apiBaseURL`, with the Run's own Bearer token. Amounts arrive in cents;
 * int64 timestamps are epoch milliseconds (Connect JSON sends them as strings).
 * Recent spend comes from the same service's `GetFilteredUsageEvents`, summed
 * the way CodexBar sums Cursor's usage events. An account the service reports
 * no plan usage for (an Enterprise member's) takes its allowance from the
 * dashboard's usage summary, as CodexBar reads it (`applyUsageSummary`).
 *
 * The snapshot is plain, versioned data: it crosses module copies
 * (`processShared`), processes (the shared cache file) and the RPC boundary.
 * This module stays free of transport imports so a TUI can load it; the
 * fetch lives in `usage-fetch.ts`.
 */
export const USAGE_SNAPSHOT_VERSION = 1;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** CodexBar's history window for the cost rows. */
export const USAGE_SPEND_DAYS = 7;
const ON_PACE_BAND = 2;
function record(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value : undefined;
}
/** A field under its Connect JSON name or its proto name. */
function field(source, camel, snake) {
    if (!source)
        return undefined;
    return source[camel] ?? source[snake];
}
/** A proto number: absent means the proto3 default 0 only for non-optional fields, so callers pass `fallback`. */
function num(value, fallback) {
    if (value === undefined || value === null)
        return fallback;
    const parsed = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
    return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : fallback;
}
function text(value) {
    return typeof value === "string" && value.trim() !== "" ? value : undefined;
}
function epochMs(value) {
    const parsed = num(value);
    return parsed !== undefined && parsed > 0 ? parsed : undefined;
}
function percent(value) {
    return Math.min(100, Math.max(0, value));
}
function usd(cents) {
    return cents / 100;
}
function includedPeriod(value) {
    if (value === "INCLUDED_USAGE_PERIOD_WEEKLY" || value === 2)
        return "weekly";
    if (value === "INCLUDED_USAGE_PERIOD_MONTHLY" || value === 1)
        return "monthly";
    return undefined;
}
function lane(id, label, spentCents, limitCents, reportedPercent) {
    const usedPercent = reportedPercent ??
        (spentCents !== undefined && limitCents !== undefined && limitCents > 0 ? spentCents / limitCents * 100 : undefined);
    if (usedPercent === undefined)
        return undefined;
    return {
        id,
        label,
        usedPercent: percent(usedPercent),
        ...(spentCents === undefined ? {} : { spentUsd: usd(spentCents) }),
        ...(limitCents === undefined || limitCents <= 0 ? {} : { limitUsd: usd(limitCents) }),
    };
}
/**
 * Cursor IDE's settings usage view counts included usage from Cursor's lane
 * percentages whenever Cursor reports any of them.
 */
function separateLanes(planUsage) {
    return ["totalPercentUsed", "autoPercentUsed", "apiPercentUsed"].some((name) => num(field(planUsage, name, name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`))) !== undefined);
}
/** The plan lanes: Cursor IDE's total, its Auto bucket (Cursor's own models) and its API bucket (third-party models). */
function lanes(planUsage) {
    if (!planUsage)
        return [];
    const included = num(field(planUsage, "includedSpend", "included_spend"), 0);
    const limit = num(field(planUsage, "limit", "limit"), 0);
    const totalPercent = num(field(planUsage, "totalPercentUsed", "total_percent_used"));
    // Cursor IDE's settings view takes the reported total percent (included
    // spend stops at the limit while bonus usage continues); without it, included
    // spend over the limit, as its usage bar does.
    const total = limit > 0 && totalPercent === undefined
        ? lane("total", "Total", included, limit, undefined)
        : lane("total", "Total", included, limit > 0 ? limit : undefined, totalPercent);
    const cursor = lane("cursor", "Cursor", num(field(planUsage, "autoSpend", "auto_spend")), num(field(planUsage, "autoLimit", "auto_limit")), num(field(planUsage, "autoPercentUsed", "auto_percent_used")));
    const thirdParty = lane("thirdParty", "Third Party", num(field(planUsage, "apiSpend", "api_spend")), num(field(planUsage, "apiLimit", "api_limit")), num(field(planUsage, "apiPercentUsed", "api_percent_used")));
    return [total, cursor, thirdParty].filter((entry) => entry !== undefined);
}
function extra(spendLimitUsage) {
    if (!spendLimitUsage)
        return undefined;
    const individualLimit = num(field(spendLimitUsage, "individualLimit", "individual_limit"));
    const pooledLimit = num(field(spendLimitUsage, "pooledLimit", "pooled_limit"));
    // A personal cap wins; a team member without one spends against the pooled budget.
    if (individualLimit === undefined && pooledLimit !== undefined) {
        return {
            usedUsd: usd(num(field(spendLimitUsage, "pooledUsed", "pooled_used"), 0)),
            ...(pooledLimit > 0 ? { limitUsd: usd(pooledLimit) } : {}),
            pooled: true,
        };
    }
    const used = num(field(spendLimitUsage, "individualUsed", "individual_used"), 0);
    if (used <= 0 && (individualLimit === undefined || individualLimit <= 0))
        return undefined;
    return {
        usedUsd: usd(used),
        ...(individualLimit !== undefined && individualLimit > 0 ? { limitUsd: usd(individualLimit) } : {}),
        pooled: false,
    };
}
function plan(planInfo) {
    const name = text(field(planInfo, "planName", "plan_name"));
    if (!name)
        return undefined;
    const price = text(field(planInfo, "price", "price"));
    const included = num(field(planInfo, "includedAmountCents", "included_amount_cents"));
    return {
        name,
        ...(price ? { price } : {}),
        ...(included !== undefined && included > 0 ? { includedUsd: usd(included) } : {}),
    };
}
/** Builds a snapshot from the two responses; a missing plan response keeps the usage, as in Cursor IDE. */
export function normalizeCursorUsage(usage, planInfoResponse, fetchedAt) {
    const planInfo = record(field(planInfoResponse, "planInfo", "plan_info"));
    const period = includedPeriod(field(planInfo, "includedUsagePeriod", "included_usage_period")) ?? "monthly";
    const reportedStart = epochMs(field(usage, "billingCycleStart", "billing_cycle_start"));
    const reportedEnd = epochMs(field(usage, "billingCycleEnd", "billing_cycle_end"));
    // An account without plan usage can get both dates set to the request time
    // (#272): an empty cycle is no cycle, and the plan's end stands in.
    const cycleKnown = reportedStart === undefined || reportedEnd === undefined || reportedEnd > reportedStart;
    const cycleStart = cycleKnown ? reportedStart : undefined;
    const cycleEnd = (cycleKnown ? reportedEnd : undefined) ??
        epochMs(field(planInfo, "billingCycleEnd", "billing_cycle_end"));
    const weeklyReset = epochMs(field(planInfo, "includedUsageResetsAt", "included_usage_resets_at"));
    // Cursor IDE: a weekly plan resets at its included-usage reset, others at the billing cycle end.
    const resetsAt = period === "weekly" ? weeklyReset : cycleEnd;
    const windowStart = period === "weekly" ? (weeklyReset === undefined ? undefined : weeklyReset - WEEK_MS) : cycleStart;
    const planUsage = record(field(usage, "planUsage", "plan_usage"));
    // Cursor IDE: messages only while Cursor enables the display; with lane
    // percentages, the Auto message (which reads the total lane) before the
    // generic one, as its separate usage bars do for Auto.
    const message = field(usage, "enabled", "enabled") !== true
        ? undefined
        : (separateLanes(planUsage) ? text(field(usage, "autoModelSelectedDisplayMessage", "auto_model_selected_display_message")) : undefined) ??
            text(field(usage, "displayMessage", "display_message"));
    const planEntry = plan(planInfo);
    const extraEntry = extra(record(field(usage, "spendLimitUsage", "spend_limit_usage")));
    return {
        version: USAGE_SNAPSHOT_VERSION,
        fetchedAt,
        period,
        ...(windowStart === undefined ? {} : { windowStart }),
        ...(resetsAt === undefined ? {} : { resetsAt }),
        lanes: lanes(planUsage),
        ...(extraEntry ? { extra: extraEntry } : {}),
        ...(planEntry ? { plan: planEntry } : {}),
        ...(message ? { message } : {}),
    };
}
/**
 * Whether `GetCurrentPeriodUsage` reported plan usage. Cursor CLI's `/usage`
 * treats an answer without it as an Enterprise account's; such an account's
 * allowance is reported only by the dashboard's usage summary
 * (`applyUsageSummary`).
 */
export function reportsPlanUsage(usage) {
    return record(field(usage, "planUsage", "plan_usage")) !== undefined;
}
/** A block of the usage summary, unless Cursor reports it disabled. Amounts are cents. */
function enabledBlock(value) {
    const block = record(value);
    if (!block || (block.enabled !== undefined && block.enabled !== true))
        return undefined;
    for (const amount of [block.used, block.limit, block.totalPercentUsed, block.autoPercentUsed, block.apiPercentUsed]) {
        if (amount == null)
            continue;
        if (typeof amount === "string" && !/^\d+(?:\.\d+)?$/.test(amount))
            return undefined;
        if ((num(amount) ?? -1) < 0)
            return undefined;
    }
    return block;
}
/** A lane spent against a cap; an uncapped or unreported block has none. */
function cappedLane(id, label, block) {
    const limit = num(block?.limit);
    return limit !== undefined && limit > 0 ? lane(id, label, num(block?.used), limit, undefined) : undefined;
}
/**
 * The lanes of the dashboard's usage summary, in CodexBar's order: the
 * personal plan (its total and its Auto and API percentages, as Cursor IDE
 * reads them from `planUsage`), else the member's own allowance
 * (`individualUsage.overall`, an Enterprise member's), else the team's pooled
 * allowance.
 */
function summaryLanes(summary) {
    const individual = record(summary.individualUsage);
    const plan = enabledBlock(individual?.plan);
    if (plan) {
        const limit = num(plan.limit);
        const planLanes = [
            lane("total", "Total", num(plan.used), limit !== undefined && limit > 0 ? limit : undefined, num(plan.totalPercentUsed)),
            lane("cursor", "Cursor", undefined, undefined, num(plan.autoPercentUsed)),
            lane("thirdParty", "Third Party", undefined, undefined, num(plan.apiPercentUsed)),
        ].filter((entry) => entry !== undefined);
        if (planLanes.length > 0)
            return planLanes;
    }
    const overall = cappedLane("total", "Total", enabledBlock(individual?.overall));
    if (overall)
        return [overall];
    const pooled = cappedLane("total", "Team", enabledBlock(record(summary.teamUsage)?.pooled));
    return pooled ? [pooled] : [];
}
/** On-demand usage like `extra`: a personal cap wins; a member without one spends the team's budget. */
function summaryExtra(summary) {
    const individual = enabledBlock(record(summary.individualUsage)?.onDemand);
    const team = enabledBlock(record(summary.teamUsage)?.onDemand);
    const pooled = num(individual?.limit) === undefined && num(team?.used) !== undefined;
    const block = pooled ? team : individual;
    const used = num(block?.used);
    const limit = num(block?.limit);
    if (used === undefined || (!pooled && used === 0 && !limit))
        return undefined;
    return {
        usedUsd: usd(used),
        ...(limit ? { limitUsd: usd(limit) } : {}),
        pooled,
    };
}
// Date.parse also accepts loose numbers as local dates and normalizes impossible days.
const DASHBOARD_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
function isoMs(value) {
    if (typeof value !== "string" || !DASHBOARD_TIMESTAMP.test(value))
        return undefined;
    const parsed = Date.parse(value);
    if (!Number.isFinite(parsed) || parsed <= 0)
        return undefined;
    const day = value.slice(0, 10);
    return new Date(day).toISOString().startsWith(day) ? parsed : undefined;
}
/**
 * Completes a snapshot whose usage call reported no plan usage with the
 * dashboard's `GET /api/usage-summary` answer, as CodexBar reads it: lanes and
 * extra usage the RPC did not report, and on a monthly plan the summary's
 * billing cycle, which the RPC can report empty for such an account.
 */
export function applyUsageSummary(snapshot, summary) {
    const lanes = snapshot.lanes.length > 0 ? snapshot.lanes : summaryLanes(summary);
    const extraEntry = snapshot.extra ?? summaryExtra(summary);
    const start = isoMs(summary.billingCycleStart);
    const end = isoMs(summary.billingCycleEnd);
    const cycle = snapshot.period === "monthly" && start !== undefined && end !== undefined && end > start
        ? { windowStart: start, resetsAt: end }
        : {};
    return { ...snapshot, ...cycle, lanes, ...(extraEntry ? { extra: extraEntry } : {}) };
}
/** The local calendar day of `at`, as `YYYY-MM-DD`. */
export function localDay(at) {
    const date = new Date(at);
    const pad = (value) => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
/** Local midnight `days - 1` days before `now`'s day: CodexBar's rolling window start. */
export function spendWindowStart(now, days = USAGE_SPEND_DAYS) {
    const date = new Date(now);
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - (Math.max(1, days) - 1));
    return date.getTime();
}
/** Adds non-negative cents; any missing or invalid amount makes the sum unknown. */
function addCents(sum, cents) {
    return sum === undefined || cents === undefined || cents < 0 ? undefined : sum + cents;
}
/**
 * Sums the window's events like CodexBar: the metered total over every event
 * with a timestamp; token cost, tokens and requests over events that used
 * tokens; today's cost over those of `now`'s local day. `charged_cents` is an
 * optional field, so an event without it leaves the metered total unknown.
 */
export function summarizeUsageEvents(events, since, now, days = USAGE_SPEND_DAYS) {
    const today = localDay(now);
    let metered = 0;
    let cost = 0;
    let todayCost = 0;
    let tokens = 0;
    let requests = 0;
    let timed = 0;
    for (const event of events) {
        const at = epochMs(field(event, "timestamp", "timestamp"));
        if (at === undefined)
            continue;
        timed++;
        metered = addCents(metered, num(field(event, "chargedCents", "charged_cents")));
        const usage = record(field(event, "tokenUsage", "token_usage"));
        const used = ["inputTokens", "outputTokens", "cacheWriteTokens", "cacheReadTokens"]
            .reduce((total, name) => total + Math.max(0, num(field(usage, name, name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)), 0)), 0);
        if (used <= 0)
            continue;
        tokens += used;
        requests++;
        // `total_cents` is a plain proto3 double: Connect JSON omits it when 0.
        const totalCents = field(usage, "totalCents", "total_cents");
        const cents = totalCents === undefined || totalCents === null ? 0 : num(totalCents);
        cost = addCents(cost, cents);
        if (localDay(at) === today)
            todayCost = addCents(todayCost, cents);
    }
    return {
        days,
        since,
        ...(metered === undefined || timed === 0 ? {} : { meteredUsd: usd(metered) }),
        ...(cost === undefined ? {} : { costUsd: usd(cost) }),
        tokens,
        requests,
        today: { day: today, ...(todayCost === undefined ? {} : { costUsd: usd(todayCost) }) },
    };
}
/** Pace of one lane against the time elapsed in its window (CodexBar-style). */
export function usagePace(usedPercent, windowStart, resetsAt, now = Date.now()) {
    if (windowStart === undefined || resetsAt === undefined || resetsAt <= windowStart)
        return undefined;
    if (now < windowStart || now >= resetsAt)
        return undefined;
    const elapsed = now - windowStart;
    const expectedPercent = percent(elapsed / (resetsAt - windowStart) * 100);
    const deltaPercent = usedPercent - expectedPercent;
    const stage = Math.abs(deltaPercent) <= ON_PACE_BAND ? "onPace" : deltaPercent > 0 ? "deficit" : "reserve";
    if (usedPercent >= 100)
        return { expectedPercent, deltaPercent, stage, lastsUntilReset: false, runsOutInMs: 0 };
    if (usedPercent <= 0 || elapsed <= 0)
        return { expectedPercent, deltaPercent, stage, lastsUntilReset: true };
    const runsOutInMs = (100 - usedPercent) / (usedPercent / elapsed);
    return now + runsOutInMs >= resetsAt
        ? { expectedPercent, deltaPercent, stage, lastsUntilReset: true }
        : { expectedPercent, deltaPercent, stage, lastsUntilReset: false, runsOutInMs };
}
/** Accepts only a snapshot of this version with sane values; anything else is treated as absent. */
export function parseCursorUsageSnapshot(value) {
    const source = record(value);
    if (!source || source.version !== USAGE_SNAPSHOT_VERSION)
        return undefined;
    if (typeof source.fetchedAt !== "number" || !Number.isFinite(source.fetchedAt))
        return undefined;
    if (source.period !== "monthly" && source.period !== "weekly")
        return undefined;
    if (!Array.isArray(source.lanes))
        return undefined;
    const validLane = (entry) => {
        const item = record(entry);
        return item !== undefined && typeof item.label === "string" &&
            (item.id === "total" || item.id === "cursor" || item.id === "thirdParty") &&
            typeof item.usedPercent === "number" && Number.isFinite(item.usedPercent);
    };
    if (!source.lanes.every(validLane))
        return undefined;
    if (source.spend !== undefined && !validSpend(source.spend)) {
        const { spend: _spend, ...rest } = source;
        return rest;
    }
    return source;
}
function validSpend(value) {
    const spend = record(value);
    const today = record(spend?.today);
    const amount = (entry) => entry === undefined || (typeof entry === "number" && Number.isFinite(entry));
    return spend !== undefined && today !== undefined && typeof today.day === "string" && amount(today.costUsd) &&
        [spend.days, spend.since, spend.tokens, spend.requests].every((entry) => typeof entry === "number" && Number.isFinite(entry)) &&
        amount(spend.meteredUsd) && amount(spend.costUsd);
}
