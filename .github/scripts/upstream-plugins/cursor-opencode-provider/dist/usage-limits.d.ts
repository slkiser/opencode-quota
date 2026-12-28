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
export declare const USAGE_SNAPSHOT_VERSION = 1;
export type UsageLaneId = "total" | "cursor" | "thirdParty";
export interface UsageLane {
    readonly id: UsageLaneId;
    readonly label: string;
    /** 0–100. */
    readonly usedPercent: number;
    readonly spentUsd?: number;
    readonly limitUsd?: number;
}
export interface UsageExtra {
    readonly usedUsd: number;
    readonly limitUsd?: number;
    readonly pooled: boolean;
}
export interface UsagePlan {
    readonly name: string;
    readonly price?: string;
    readonly includedUsd?: number;
}
/**
 * Spend over CodexBar's rolling window: the last `days` local calendar days,
 * today included. Costs are absent when an event omits its amount, so a
 * partial sum never reads as the window's total.
 */
export interface UsageSpend {
    readonly days: number;
    /** Local midnight that starts the window (epoch ms). */
    readonly since: number;
    /** What Cursor's plan deducted: the events' `chargedCents`. */
    readonly meteredUsd?: number;
    /** The events' token cost at API rates (`tokenUsage.totalCents`). */
    readonly costUsd?: number;
    readonly tokens: number;
    /** Events that used tokens. */
    readonly requests: number;
    /** The fetch's local day (`YYYY-MM-DD`) and its token cost. */
    readonly today: {
        readonly day: string;
        readonly costUsd?: number;
    };
}
/** One `UsageEventDisplay` from `GetFilteredUsageEvents`, as Connect JSON. */
export type UsageEvent = Readonly<Record<string, unknown>>;
export interface CursorUsageSnapshot {
    readonly version: typeof USAGE_SNAPSHOT_VERSION;
    readonly fetchedAt: number;
    readonly period: "monthly" | "weekly";
    /** Start of the window the lanes count (epoch ms), when known. */
    readonly windowStart?: number;
    /** When the lanes reset (epoch ms), when known. */
    readonly resetsAt?: number;
    readonly lanes: readonly UsageLane[];
    readonly extra?: UsageExtra;
    readonly plan?: UsagePlan;
    /** Cursor's own usage line, shown only when Cursor enables its display. */
    readonly message?: string;
    /** Recent spend; absent when the events could not be read in full. */
    readonly spend?: UsageSpend;
}
export interface UsagePace {
    readonly expectedPercent: number;
    /** Used minus expected, in percentage points. */
    readonly deltaPercent: number;
    readonly stage: "onPace" | "deficit" | "reserve";
    readonly lastsUntilReset: boolean;
    /** Milliseconds until the lane runs out, when it runs out before the reset. */
    readonly runsOutInMs?: number;
}
/** CodexBar's history window for the cost rows. */
export declare const USAGE_SPEND_DAYS = 7;
type Json = Record<string, unknown>;
/** Builds a snapshot from the two responses; a missing plan response keeps the usage, as in Cursor IDE. */
export declare function normalizeCursorUsage(usage: Json, planInfoResponse: Json | undefined, fetchedAt: number): CursorUsageSnapshot;
/**
 * Whether `GetCurrentPeriodUsage` reported plan usage. Cursor CLI's `/usage`
 * treats an answer without it as an Enterprise account's; such an account's
 * allowance is reported only by the dashboard's usage summary
 * (`applyUsageSummary`).
 */
export declare function reportsPlanUsage(usage: Json): boolean;
/**
 * Completes a snapshot whose usage call reported no plan usage with the
 * dashboard's `GET /api/usage-summary` answer, as CodexBar reads it: lanes and
 * extra usage the RPC did not report, and on a monthly plan the summary's
 * billing cycle, which the RPC can report empty for such an account.
 */
export declare function applyUsageSummary(snapshot: CursorUsageSnapshot, summary: Json): CursorUsageSnapshot;
/** The local calendar day of `at`, as `YYYY-MM-DD`. */
export declare function localDay(at: number): string;
/** Local midnight `days - 1` days before `now`'s day: CodexBar's rolling window start. */
export declare function spendWindowStart(now: number, days?: number): number;
/**
 * Sums the window's events like CodexBar: the metered total over every event
 * with a timestamp; token cost, tokens and requests over events that used
 * tokens; today's cost over those of `now`'s local day. `charged_cents` is an
 * optional field, so an event without it leaves the metered total unknown.
 */
export declare function summarizeUsageEvents(events: readonly UsageEvent[], since: number, now: number, days?: number): UsageSpend;
/** Pace of one lane against the time elapsed in its window (CodexBar-style). */
export declare function usagePace(usedPercent: number, windowStart: number | undefined, resetsAt: number | undefined, now?: number): UsagePace | undefined;
/** Accepts only a snapshot of this version with sane values; anything else is treated as absent. */
export declare function parseCursorUsageSnapshot(value: unknown): CursorUsageSnapshot | undefined;
export {};
