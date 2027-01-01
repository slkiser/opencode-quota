/**
 * Fetches a Cursor usage snapshot from Cursor's DashboardService (see
 * `usage-limits.ts`), completed by the dashboard's usage summary for an
 * account the service reports no plan usage for.
 */
import { type CursorUsageSnapshot } from "./usage-limits.js";
export interface FetchCursorUsageOptions {
    readonly apiBaseURL?: string;
    /** Cursor's website, which serves the dashboard's usage summary (`https://cursor.com`). */
    readonly websiteBaseURL?: string;
    readonly timeoutMs?: number;
    readonly now?: () => number;
}
/**
 * Cursor's web session cookie for an access token, as CodexBar builds it from
 * Cursor's own app login: `WorkosCursorSessionToken=<user id>::<token>`, the
 * user id being what follows the last `|` of the token's `sub`. `undefined` for a
 * token without a usable one.
 */
export declare function cursorSessionCookie(token: string): string | undefined;
/**
 * Reads the three calls in parallel. The usage call decides success; a failed
 * plan call drops only the plan fields, and failed or incomplete events only
 * the spend. When the usage call fails, the others are cancelled and settled
 * before the failure is reported, so no event page is requested after it.
 * Usage without plan usage (an Enterprise member's) is completed by the
 * dashboard's usage summary for the account's team, read meanwhile; without
 * the summary it stays as the service reported it.
 */
export declare function fetchCursorUsage(token: string, options?: FetchCursorUsageOptions): Promise<CursorUsageSnapshot>;
