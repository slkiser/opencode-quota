import { spawnSync } from "node:child_process";
export function processAlive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (error) {
        return error.code === "EPERM";
    }
}
/** Slack for `ps` rounding and the time between a command's start and its record. */
const START_SLACK_MS = 10_000;
/** True when `pid` now belongs to a process younger than `startedAt`, so the original one is gone. */
export function pidReusedSince(pid, startedAt) {
    const { status, stdout } = spawnSync("ps", ["-o", "etime=", "-p", String(pid)], { encoding: "utf8", timeout: 2_000 });
    // [[dd-]hh:]mm:ss on Linux and macOS; without it, trust the PID.
    const elapsed = status === 0 ? /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec(stdout.trim()) : null;
    if (!elapsed)
        return false;
    const [days, hours, minutes, seconds] = elapsed.slice(1).map((part) => Number(part ?? 0));
    const age = (((days * 24 + hours) * 60 + minutes) * 60 + seconds) * 1_000;
    return age + START_SLACK_MS < Date.now() - startedAt;
}
