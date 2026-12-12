import type { CursorShellPolicy } from "./shell-timeout.js";
/** Host-visible status of a launcher that reports a hard timeout, as timeout(1) uses. */
export declare const TIMEOUT_EXIT_CODE = 124;
export type ManagedTerminal = {
    command: string;
    directory: string;
    file: string;
    shellId: number;
};
/**
 * Set `variable` to the payload shell and leave that shell's options in "$@". Hooks run a wrapper
 * with the host's shell and the options the host puts before `-c` as its arguments (OpenCode 2.2.7+
 * runs zsh as `zsh +o nomatch -c <command>`), so the payload runs the argv the host would have run.
 * A wrapper run inline, with no arguments, uses `fallback`.
 */
export declare function payloadShellLines(variable: string, fallback: string): string[];
/**
 * `cursor_own_group LOG COMMAND...` starts COMMAND detached, as a process group of its own, and
 * sets `cursor_started` to its pid. A host signals the process group of the command it ran, also
 * after a successful exit: OpenCode 2.3.0's process daemon keeps that group reserved and SIGKILLs it
 * 25 shell commands later. Bash job control (`set -m`) gives a job its own group on macOS too,
 * where `setsid` is not a standard executable. COMMAND does not inherit fd 5.
 */
export declare const START_IN_OWN_GROUP: string;
/** A detached supervisor owns its command group and durable terminal record. */
export declare function createManagedTerminal(policy: CursorShellPolicy, root: string): ManagedTerminal;
/**
 * Denied/unstarted commands leave no reserved record; running jobs are durable.
 * A launcher claims its job before it starts anything and hands the claim back
 * when startup fails, so only a release that takes the claim removes files.
 */
export declare function releaseUnstartedTerminal(directory: string | undefined): void;
