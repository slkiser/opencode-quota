import { type CursorProviderError } from "./errors.js";
/** Plain data shared by the plugin and SDK copies, for one logical user turn. */
export type RetryBudget = {
    server: number;
    transport: number;
    retries: number;
    stallStartedAt?: number;
};
export declare function newRetryBudget(): RetryBudget;
/**
 * A host retry or tool continuation must not mint a fresh retry allowance. The
 * turn key covers the prompt up to its last user message (`retryTurnKey`), so
 * tool steps keep it, and so does a host retry: OpenCode 2.5.1 cuts a failed
 * reply back to its last tool result that ran, adding no message of its own.
 */
export declare function turnRetryBudget(sessionKey: string | undefined, turnKey: string): RetryBudget;
export declare function forgetRetryBudget(sessionKey: string | undefined, budget?: RetryBudget): void;
export declare function endlessRetriesEnabled(): boolean;
/** CLI's incomplete-stream error is explicitly transport; an idle deadline is server. */
export declare function retryCategory(failure: CursorProviderError): "server" | "transport";
/** Reserve one retry before either reopening locally or handing it to OpenCode. */
export declare function reserveRetry(budget: RetryBudget, failure: CursorProviderError, maxAttempts?: number, now?: number): void;
export declare function resetRetryBudgetsForTests(): void;
