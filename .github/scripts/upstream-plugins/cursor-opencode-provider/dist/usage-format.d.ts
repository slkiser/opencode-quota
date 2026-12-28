/**
 * CodexBar-style text for a usage state, for any client: one card per lane
 * (`Total 55% left` · `Resets in 5d 2h`, a bar, the pace, and on a monthly
 * window the daily share that lasts until the reset), as CodexBar's menu card
 * and terminal cards lay it out, then CodexBar's Cursor cost grid. Numbers use the runtime default locale, as
 * OpenCode formats its own counts; money uses the USD format of OpenCode's
 * Context sidebar.
 */
import type { UsageState } from "./usage-cache.js";
export type UsageTone = "normal" | "muted" | "warning" | "danger";
export interface UsageLine {
    readonly text: string;
    readonly tone: UsageTone;
}
export interface UsageCard {
    /** `Total 55% left`. */
    readonly title: string;
    /** `Resets in 5d 2h`, when the reset is known. */
    readonly reset?: string;
    /** 0–100, for the bar. */
    readonly leftPercent: number;
    readonly tone: UsageTone;
    /** Pace and daily share, CodexBar's two detail lines. */
    readonly details: readonly UsageLine[];
}
/** One cell of CodexBar's cost grid: a muted label over its value. */
export interface UsageMetric {
    readonly label: string;
    readonly value: string;
    /** CodexBar sets amounts of money in bold. */
    readonly emphasis: boolean;
}
/** Number formatters; a host without `Intl` (OpenCode Desktop's Psychoscript VM) passes its own. */
export interface UsageNumberFormat {
    readonly money: (value: number) => string;
    readonly compact: (value: number) => string;
    readonly percent: (value: number) => string;
}
export interface UsageView {
    readonly cards: readonly UsageCard[];
    /** CodexBar's cost grid, two cells to a row: metered, today, the window's cost, tokens and requests. */
    readonly metrics: readonly UsageMetric[];
    /** Extra usage, failures, or why there is nothing to show. */
    readonly lines: readonly UsageLine[];
    /** The plan name, for the section title. */
    readonly plan?: string;
    /** `Cursor 55% · 3P 47% · Total 55%`, for a collapsed section. */
    readonly summary?: string;
}
/** CodexBar's compact countdown: `5d 2h`, `3h 20m`, `45m`. */
export declare function formatCountdown(ms: number): string;
/** `Resets in 5d 2h`, or `Resetting` once the time has passed. */
export declare function formatResetIn(at: number, now: number): string;
/**
 * CodexBar's daily target: what is left, spread over the calendar days until
 * the reset, today included; a reset at midnight starts the next allowance.
 */
export declare function dailyShare(leftPercent: number, resetsAt: number | undefined, now: number): number | undefined;
/** The sidebar section's content, without its title. */
export declare function usageView(state: UsageState, now?: number, format?: UsageNumberFormat): UsageView;
/**
 * The TUI footer's and the desktop pill's line: the Cursor and third-party
 * lanes' left percentages, short enough not to be cut off; the reset is on
 * each card. Total stays in the cards; a plan reporting only a total shows it here.
 */
export declare function usageStatusLine(state: UsageState): UsageLine | undefined;
