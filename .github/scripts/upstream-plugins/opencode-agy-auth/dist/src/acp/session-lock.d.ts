type Waited<T> = {
    kind: "done";
    value: T;
} | {
    kind: "aborted";
} | {
    kind: "timeout";
};
/** Waits for `p`, bounded by an optional timeout and abort signal. */
export declare function waitBounded<T>(p: Promise<T>, signal: AbortSignal | undefined, timeoutMs?: number): Promise<Waited<T>>;
/**
 * Serializes steps on one OpenCode session. Resolves with a release function,
 * or undefined when `signal` aborted while waiting for the previous step.
 */
export declare function lockSession(owner: object, key: string, signal: AbortSignal | undefined): Promise<(() => void) | undefined>;
export {};
