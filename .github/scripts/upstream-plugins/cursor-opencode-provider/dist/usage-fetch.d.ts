/** Fetches a Cursor usage snapshot from Cursor's DashboardService (see `usage-limits.ts`). */
import { type CursorUsageSnapshot } from "./usage-limits.js";
export interface FetchCursorUsageOptions {
    readonly apiBaseURL?: string;
    readonly timeoutMs?: number;
    readonly now?: () => number;
}
/**
 * Reads the three calls in parallel. The usage call decides success; a failed
 * plan call drops only the plan fields, and failed or incomplete events only
 * the spend. When the usage call fails, the others are cancelled and settled
 * before the failure is reported, so no event page is requested after it.
 */
export declare function fetchCursorUsage(token: string, options?: FetchCursorUsageOptions): Promise<CursorUsageSnapshot>;
