/**
 * The provider's only child processes. Every one runs without a shell, with
 * `windowsHide` and stdio pipes the child does not share with the host.
 *
 * On Windows a console program started by a process without a console (the
 * OpenCode 2.x background service) gets a new, visible console window unless
 * it is created hidden. Both runtimes create it with `CREATE_NO_WINDOW` only
 * when `windowsHide` is set and no stdio handle is inherited, so a child here
 * never inherits one. A shell would be a second console process, and the
 * `*Sync` calls copy a child's stderr into the host's unless stdio is given.
 * `test/architecture.test.ts` keeps `node:child_process` out of every other
 * source module.
 */
import { execFile, spawnSync } from "node:child_process";
/**
 * Stdout of `file` run with `args`. Rejects with the `execFile` error when the
 * command cannot start, exits nonzero or is killed at `timeoutMs` (`killed`).
 */
export function runFile(file, args, options) {
    return new Promise((resolve, reject) => {
        execFile(file, args, { cwd: options.cwd, encoding: "utf8", timeout: options.timeoutMs, windowsHide: true }, (error, stdout) => {
            if (error)
                reject(error);
            else
                resolve(stdout);
        });
    });
}
/** Stdout of `file` run with `args` when it exits 0; `undefined` when it cannot start, fails or times out. */
export function runFileSync(file, args, timeoutMs) {
    const { status, stdout } = spawnSync(file, args, {
        encoding: "utf8",
        timeout: timeoutMs,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
    });
    return status === 0 ? stdout : undefined;
}
