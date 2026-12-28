/** Cursor terminal records over host-owned OpenCode 2.x background shells. */
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { replaceFileSync } from "./fs-replace.js";
import { pidReusedSince, processAlive } from "./process-alive.js";
import { processShared } from "./process-shared.js";
import { trace } from "./debug.js";
const MAX_NATIVE_SHELLS = 512;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
/** How much of a cut first line may be dropped to start on a whole one. */
const MAX_PARTIAL_LINE_BYTES = 64 * 1024;
const store = processShared("shell-native-views.v2", () => ({
    byPath: new Map(),
    recentExits: new Map(),
}));
function remember(map, key, value) {
    map.delete(key);
    map.set(key, value);
    while (map.size > MAX_NATIVE_SHELLS)
        map.delete(map.keys().next().value);
}
/** A running shell keeps its view: without one its own session cannot read the record. */
function rememberView(view) {
    store.byPath.delete(view.recordPath);
    store.byPath.set(view.recordPath, view);
    const excess = store.byPath.size - MAX_NATIVE_SHELLS;
    if (excess <= 0)
        return;
    const finished = [...store.byPath.values()]
        .filter((entry) => entry.final && entry !== view)
        .sort((a, b) => a.final.endedAt - b.final.endedAt);
    for (const entry of finished.slice(0, excess))
        store.byPath.delete(entry.recordPath);
}
/** Use the entire opaque handle, and stay within the Cursor uint32 wire field. */
export function nativeShellNumber(hostShellId, attempt = 0) {
    return createHash("sha256").update(hostShellId).update(String(attempt)).digest().readUInt32BE() || 1;
}
function realTerminalDirectory(directory) {
    const stat = fs.lstatSync(directory);
    return stat.isDirectory() && !stat.isSymbolicLink() && fs.realpathSync(directory) === directory;
}
/** Reserve an id within the same namespace as classic terminal records. */
export function registerNativeBackgroundedShell(input) {
    const { terminalsRoot, elapsedSeconds, ...shell } = input;
    if (!terminalsRoot || !path.isAbsolute(shell.outputFile))
        return undefined;
    try {
        const directory = fs.realpathSync(terminalsRoot);
        if (!realTerminalDirectory(directory) || fs.lstatSync(terminalsRoot).isSymbolicLink())
            return undefined;
        const existing = [...store.byPath.values()].find((view) => view.sessionKey === shell.sessionKey && view.hostShellId === shell.hostShellId
            && path.dirname(view.recordPath) === directory);
        if (existing)
            return existing;
        for (let attempt = 0; attempt < 16; attempt++) {
            const shellId = nativeShellNumber(shell.hostShellId, attempt);
            const recordPath = path.join(directory, `${shellId}.txt`);
            try {
                fs.closeSync(fs.openSync(recordPath, "wx", 0o600));
            }
            catch (error) {
                if (error.code === "EEXIST")
                    continue;
                throw error;
            }
            const view = {
                ...shell, shellId, recordPath,
                startedAt: Date.now() - Math.round((elapsedSeconds ?? 0) * 1_000),
                final: store.recentExits.get(shell.hostShellId),
                ...(shell.pid && processAlive(shell.pid) ? { localPid: true, seenAliveAt: Date.now() } : {}),
            };
            rememberView(view);
            refreshNativeTerminalIfMapped(recordPath, shell.sessionKey);
            return view;
        }
    }
    catch (error) {
        trace(`shell-native: terminal reservation failed: ${error.message}`);
    }
    return undefined;
}
/** Host lifecycle can finish before the returned background handle is captured. */
export function recordNativeShellExit(id, status, exit) {
    if (status !== "exited" && status !== "timeout" && status !== "killed")
        return;
    const known = typeof exit === "number" && Number.isSafeInteger(exit) ? exit : undefined;
    const final = { status, exit: known, endedAt: Date.now() };
    remember(store.recentExits, id, final);
    for (const view of store.byPath.values()) {
        if (view.hostShellId !== id)
            continue;
        view.final = final;
        refreshNativeTerminalIfMapped(view.recordPath, view.sessionKey);
    }
}
export function nativeShellView(recordPath) {
    return store.byPath.get(recordPath);
}
export function restoreNativeShellView(view) {
    const existing = store.byPath.get(view.recordPath);
    if (existing)
        return;
    rememberView({
        ...view,
        final: store.recentExits.get(view.hostShellId) ?? view.final,
        restored: true,
    });
}
/** Views whose live PID was checked against the job's start. */
const sameProcess = new WeakSet();
/**
 * A restarted server sends no exit event for a job that died with the old one.
 * A job it took over is still alive here, and its event arrives as usual. While
 * the server that started the job runs, only the host reports its end.
 */
function jobLost(view) {
    if (view.final || !view.localPid || !view.pid)
        return false;
    if (view.goneBy !== undefined)
        return true;
    if (!view.restored)
        return false;
    const lost = !processAlive(view.pid)
        || (!sameProcess.has(view) && pidReusedSince(view.pid, view.startedAt));
    if (lost) {
        view.goneBy = Date.now();
        return true;
    }
    sameProcess.add(view);
    return false;
}
/** Note that the job's process still runs, so a later loss has a lower bound. */
function noteAlive(view) {
    if (!view.final && view.localPid && view.pid && processAlive(view.pid))
        view.seenAliveAt = Date.now();
}
/**
 * Neither host nor provider saw a lost job end. Report its last sign of life,
 * its newest output or a running process, and when it was found gone.
 */
function lostExit(view) {
    let output = view.startedAt;
    try {
        output = fs.statSync(view.outputFile).mtimeMs;
    }
    catch { /* the output is gone too */ }
    const endedAt = Math.round(Math.max(view.startedAt, output, view.seenAliveAt ?? 0));
    const goneBy = view.goneBy ?? endedAt;
    const notice = "\n[The OpenCode server stopped before the command finished; its exit status is unknown."
        + ` It was last seen running at ${new Date(endedAt).toISOString()} and was gone by ${new Date(goneBy).toISOString()}.]\n`;
    return { final: { status: "killed", endedAt }, notice };
}
/** The newest output and how many earlier bytes are left out; a cut body starts with a notice. */
function readNativeBody(outputFile) {
    const fd = fs.openSync(outputFile, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.nlink !== 1)
            throw new Error("Unsafe shell output file");
        const size = Math.min(stat.size, MAX_OUTPUT_BYTES);
        const bytes = Buffer.alloc(size);
        const start = stat.size - size;
        const tail = bytes.subarray(0, fs.readSync(fd, bytes, 0, size, start));
        if (start === 0)
            return { body: tail, omitted: 0 };
        const cut = tail.subarray(0, MAX_PARTIAL_LINE_BYTES).indexOf(0x0a) + 1;
        const omitted = start + cut;
        const notice = `[Earlier output omitted: the first ${omitted} bytes are only in ${outputFile}]\n`;
        return { body: Buffer.concat([Buffer.from(notice), tail.subarray(cut)]), omitted };
    }
    finally {
        fs.closeSync(fd);
    }
}
/** Only the recording session can refresh its exact path. Host events own final status. */
export function refreshNativeTerminalIfMapped(recordPath, sessionKey) {
    try {
        recordPath = path.join(fs.realpathSync(path.dirname(recordPath)), path.basename(recordPath));
    }
    catch {
        return undefined;
    }
    const view = store.byPath.get(recordPath);
    // Provider runtime roots are shared by sessions. The on-disk marker keeps a
    // projected record private even before the owning session restores its map.
    if (!view) {
        try {
            const fd = fs.openSync(recordPath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
            try {
                if (!fs.fstatSync(fd).isFile())
                    return undefined;
                const prefix = Buffer.alloc(20);
                const read = fs.readSync(fd, prefix, 0, prefix.length, 0);
                if (prefix.subarray(0, read).toString().startsWith("---\nnative_shell: "))
                    return "foreign";
            }
            finally {
                fs.closeSync(fd);
            }
        }
        catch { /* Missing records are handled by the ordinary reader. */ }
        return undefined;
    }
    if (view.sessionKey !== sessionKey)
        return "foreign";
    let temporary;
    try {
        if (!realTerminalDirectory(path.dirname(recordPath)))
            throw new Error("Unsafe shell terminal directory");
        const lost = jobLost(view) ? lostExit(view) : undefined;
        if (!lost)
            noteAlive(view);
        const final = lost?.final ?? view.final;
        const elapsed = Math.max(0, (final?.endedAt ?? Date.now()) - view.startedAt);
        const status = !final ? "running"
            : final.status === "killed" ? "aborted"
                : final.status === "exited" && final.exit === 0 ? "succeeded" : "failed";
        let output;
        try {
            output = readNativeBody(view.outputFile);
        }
        catch {
            output = { body: Buffer.from("[Host shell output unavailable]\n"), omitted: 0 };
        }
        const header = [
            "---", "native_shell: true", `pid: ${view.pid ?? 0}`,
            `cwd: ${JSON.stringify(view.workingDirectory)}`, `command: ${JSON.stringify(view.command)}`,
            `status: ${status.padEnd(9)}`, `started_at: ${new Date(view.startedAt).toISOString()}`,
            `running_for_ms: ${elapsed}`,
            ...(output.omitted ? [`output_omitted_bytes: ${output.omitted}`] : []),
            "---", "",
        ].join("\n");
        const footer = final
            ? `${lost?.notice ?? ""}\n---\nexit_code: ${final.exit ?? "unknown"}\nelapsed_ms: ${elapsed}\nended_at: ${new Date(final.endedAt).toISOString()}\n---\n`
            : "";
        temporary = `${recordPath}.${randomUUID()}.tmp`;
        fs.writeFileSync(temporary, Buffer.concat([Buffer.from(header), output.body, Buffer.from(footer)]), { mode: 0o600, flag: "wx" });
        replaceFileSync(temporary, recordPath);
        temporary = undefined;
    }
    catch (error) {
        trace(`shell-native: terminal refresh failed: ${error.message}`);
    }
    finally {
        if (temporary) {
            try {
                fs.rmSync(temporary, { force: true });
            }
            catch { /* best effort */ }
        }
    }
    return "owned";
}
export function resetNativeShellViews() {
    store.byPath.clear();
    store.recentExits.clear();
}
