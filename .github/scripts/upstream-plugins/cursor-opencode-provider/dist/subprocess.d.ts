/**
 * Stdout of `file` run with `args`. Rejects with the `execFile` error when the
 * command cannot start, exits nonzero or is killed at `timeoutMs` (`killed`).
 */
export declare function runFile(file: string, args: readonly string[], options: {
    readonly cwd: string;
    readonly timeoutMs: number;
}): Promise<string>;
/** Stdout of `file` run with `args` when it exits 0; `undefined` when it cannot start, fails or times out. */
export declare function runFileSync(file: string, args: readonly string[], timeoutMs: number): string | undefined;
