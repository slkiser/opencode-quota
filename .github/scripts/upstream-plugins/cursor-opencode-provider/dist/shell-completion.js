/**
 * Completion notices for Cursor-managed background shells (#150).
 *
 * Classic 1.x: watches `terminals/<id>.txt` records (not PIDs), batches ready
 * completions as `<background-result>` host notes, and deduplicates against
 * AwaitShell / footer reads / Stop. Persistence is snapshot field 24.
 *
 * OpenCode 2.x native jobs: the host already emits `<background-result>`; this
 * module only tracks those shell ids so {@link filterHostBackgroundResultNotes}
 * can enforce one-report / AwaitShell-final / Stop suppressions. No file poller.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { replaceFileSync } from "./fs-replace.js";
import { processShared } from "./process-shared.js";
import { formatShellCompletionNote, hostNoteBody, isBackgroundResultHostNote } from "./protocol/host-notes.js";
import { finalizeLostTerminal, readTerminalHeader } from "./runtime-files.js";
import { trace } from "./debug.js";
import { nativeShellView, restoreNativeShellView } from "./shell-native.js";
const POLL_MS = 1_000;
const OUTPUT_TAIL_CHARS = 4_000;
const MAX_WATCHES = 512;
const store = () => processShared("shell-completions.v2", () => ({
    watches: new Map(),
    awaiting: new Map(),
    awaitCalls: new Map(),
    compacting: new Map(),
    timer: undefined,
    idleDeliverers: new Map(),
    onReady: undefined,
}));
/** Shell calls that can end another shell, from their start until shortly after they end. */
const killCalls = processShared("shell-kill-calls.v1", () => new Map());
const KILL_COMMAND = /\b(?:p?kill|killall|fuser)\b/;
/** A signalled process may take a moment to stop. */
const KILL_GRACE_MS = 10_000;
const MAX_KILL_CALLS = 256;
export function beginShellKillCall(callId, sessionKey, command) {
    if (!sessionKey || killCalls.has(callId) || !KILL_COMMAND.test(command))
        return;
    killCalls.set(callId, { sessionKey, startedAt: Date.now() });
    while (killCalls.size > MAX_KILL_CALLS)
        killCalls.delete(killCalls.keys().next().value);
}
export function endShellKillCall(callId) {
    const call = killCalls.get(callId);
    if (call)
        call.endedAt ??= Date.now();
}
/** A classic record's end time has whole seconds. */
function killedBySession(sessionKey, endedAt) {
    return [...killCalls.values()].some((call) => call.sessionKey === sessionKey
        && endedAt + 1_000 > call.startedAt && endedAt <= (call.endedAt ?? Infinity) + KILL_GRACE_MS);
}
function watchKey(sessionKey, shellId) {
    return `${sessionKey}:${shellId}`;
}
function classicWatchPath(cacheDir, sessionKey, shellId) {
    const name = createHash("sha256").update(watchKey(sessionKey, shellId)).digest("hex");
    return path.join(cacheDir, "shell-notices", `${name}.json`);
}
/** A small index lets an idle classic server restore watches without decoding every snapshot. */
export async function restoreClassicShellWatches(cacheDir) {
    const directory = path.join(cacheDir, "shell-notices");
    const sessions = new Map();
    try {
        const files = await fs.promises.readdir(directory, { withFileTypes: true });
        for (const file of files) {
            if (!file.isFile() || !/^[0-9a-f]{64}\.json$/.test(file.name))
                continue;
            const filename = path.join(directory, file.name);
            try {
                const handle = await fs.promises.open(filename, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
                let entry;
                try {
                    const stat = await handle.stat();
                    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 256 * 1024)
                        continue;
                    // The runtime's terminal retention bounds the useful life of the index.
                    if (Date.now() - stat.mtimeMs > 7 * 24 * 60 * 60_000) {
                        await fs.promises.unlink(filename);
                        continue;
                    }
                    entry = JSON.parse(await handle.readFile("utf8"));
                }
                finally {
                    await handle.close();
                }
                if (typeof entry?.sessionKey !== "string" || !Number.isSafeInteger(entry.shellId)
                    || typeof entry.recordPath !== "string" || !path.isAbsolute(entry.recordPath)
                    || path.basename(entry.recordPath) !== `${entry.shellId}.txt`
                    || filename !== classicWatchPath(cacheDir, entry.sessionKey, entry.shellId))
                    continue;
                const watches = sessions.get(entry.sessionKey) ?? [];
                watches.push({ ...entry, classicCacheDir: cacheDir });
                sessions.set(entry.sessionKey, watches);
            }
            catch (error) {
                if (error.code !== "ENOENT")
                    trace("shell-completion: could not restore classic watch");
            }
        }
    }
    catch (error) {
        if (error.code !== "ENOENT")
            trace("shell-completion: could not read classic watch index");
    }
    for (const [sessionKey, watches] of sessions)
        restoreShellCompletions(sessionKey, JSON.stringify({ watches }));
}
function saveClassicWatch(watch) {
    if (!watch.classicCacheDir)
        return;
    const file = classicWatchPath(watch.classicCacheDir, watch.sessionKey, watch.shellId);
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
        fs.writeFileSync(temporary, JSON.stringify(watch), { flag: "wx", mode: 0o600 });
        replaceFileSync(temporary, file);
    }
    catch {
        trace("shell-completion: could not save classic watch");
    }
    finally {
        try {
            fs.rmSync(temporary, { force: true });
        }
        catch { /* best effort */ }
    }
}
/** Install classic idle delivery and unregister it when this host instance disposes. */
export function setShellCompletionIdleDeliver(deliver) {
    const s = store();
    const owner = Symbol();
    s.idleDeliverers.set(owner, deliver);
    if ([...s.watches.values()].some((watch) => watch.phase === "watching" && canPoll(s, watch)))
        ensureTimer(s);
    return () => {
        s.idleDeliverers.delete(owner);
        stopTimerIfIdle(s);
    };
}
/**
 * Called when a held Run can take notes, or when an idle deliverer should fire.
 * The language-model layer registers this to inject / enqueue host notes.
 */
export function setShellCompletionReadyHandler(handler) {
    store().onReady = handler;
}
export function beginShellCompletionCompaction(sessionKey) {
    const compacting = store().compacting;
    compacting.set(sessionKey, (compacting.get(sessionKey) ?? 0) + 1);
}
export function endShellCompletionCompaction(sessionKey) {
    const s = store();
    const depth = s.compacting.get(sessionKey) ?? 0;
    if (depth > 1) {
        s.compacting.set(sessionKey, depth - 1);
        return;
    }
    s.compacting.delete(sessionKey);
    queueMicrotask(() => {
        if ([...s.watches.values()].some((watch) => watch.sessionKey === sessionKey && watch.phase === "ready")) {
            s.onReady?.(sessionKey);
        }
    });
}
/** Parse AwaitShell `task_id` from replay-safety waitArgs JSON. */
export function shellIdFromWaitArgs(waitArgs) {
    try {
        const fields = JSON.parse(waitArgs);
        const task = fields.find(([fn]) => fn === 1);
        if (!task?.[1])
            return undefined;
        const id = Number(Buffer.from(task[1], "base64").toString("utf8"));
        return Number.isSafeInteger(id) && id >= 1 ? id : undefined;
    }
    catch {
        return undefined;
    }
}
export function rememberAwaitShell(sessionKey, shellId, callId, runId = "") {
    if (!Number.isSafeInteger(shellId) || shellId < 1)
        return;
    const s = store();
    let set = s.awaiting.get(sessionKey);
    if (!set) {
        set = new Map();
        s.awaiting.set(sessionKey, set);
    }
    const calls = set.get(shellId) ?? new Set();
    const key = callId ? JSON.stringify([runId, callId]) : "";
    calls.add(key);
    set.set(shellId, calls);
    if (callId)
        s.awaitCalls.set(key, { sessionKey, shellId, runId });
    const watch = s.watches.get(watchKey(sessionKey, shellId));
    if (watch?.phase === "ready")
        watch.phase = "held";
}
/**
 * Release an AwaitShell hold. `sawFinal` drops the completion permanently (the
 * model already saw the finished state). A still-running wait only unholds.
 */
export function releaseAwaitShell(sessionKey, shellId, sawFinal, callId) {
    releaseWait(sessionKey, shellId, sawFinal, callId ? JSON.stringify(["", callId]) : "");
}
function releaseWait(sessionKey, shellId, sawFinal, key) {
    const s = store();
    s.awaitCalls.delete(key);
    const set = s.awaiting.get(sessionKey);
    const calls = set?.get(shellId);
    calls?.delete(key);
    if (calls?.size === 0)
        set?.delete(shellId);
    if (set && set.size === 0)
        s.awaiting.delete(sessionKey);
    const watch = s.watches.get(watchKey(sessionKey, shellId));
    if (!watch || watch.phase === "reported")
        return;
    if (sawFinal && !hostOwesExit(watch)) {
        watch.phase = "reported";
        watch.quiet = true;
        watch.completion = undefined;
        watch.pendingNote = undefined;
        saveClassicWatch(watch);
        return;
    }
    if (watch.phase === "held" && !set?.has(shellId)) {
        watch.phase = watch.completion || watch.pendingNote ? "ready" : "watching";
        if (watch.phase === "ready") {
            queueMicrotask(() => {
                if ([...store().watches.values()].some((entry) => entry.sessionKey === sessionKey && entry.phase === "ready")) {
                    store().onReady?.(sessionKey);
                }
            });
        }
    }
}
/** The record of a job lost with its server ends without the host's word; a later notice still counts. */
function hostOwesExit(watch) {
    const view = watch.view && nativeShellView(watch.view.recordPath);
    return !!view?.restored && !view.final;
}
/** Resolve a completed AwaitShell display call to its shell hold. */
export function releaseAwaitShellCall(runId, callId, finalShellId) {
    const key = JSON.stringify([runId, callId]);
    const tracked = store().awaitCalls.get(key);
    if (!tracked)
        return;
    releaseWait(tracked.sessionKey, tracked.shellId, finalShellId === tracked.shellId, key);
}
export function releaseRunAwaitShellCalls(runId) {
    for (const [key, tracked] of store().awaitCalls) {
        if (tracked.runId === runId)
            releaseWait(tracked.sessionKey, tracked.shellId, false, key);
    }
}
/** Provider-answered terminal read that included a completion footer. */
export function markShellCompletionSeen(sessionKey, shellId) {
    const s = store();
    const key = watchKey(sessionKey, shellId);
    const watch = s.watches.get(key);
    if (!watch) {
        // Remember as reported so a late watch registration cannot notify.
        s.watches.set(key, {
            sessionKey,
            shellId,
            command: "",
            recordPath: "",
            phase: "reported",
        });
        trimWatches(s);
        return;
    }
    if (hostOwesExit(watch))
        return;
    // Already delivered: a host retry of the delivering turn must still open its Run.
    if (watch.phase === "reported") {
        saveClassicWatch(watch);
        return;
    }
    watch.phase = "reported";
    watch.quiet = true;
    watch.completion = undefined;
    watch.pendingNote = undefined;
    saveClassicWatch(watch);
}
/** Drop queued (not yet delivered) completions for a session after Stop. */
export function dropQueuedShellCompletions(sessionKey) {
    const s = store();
    for (const watch of s.watches.values()) {
        if (watch.sessionKey !== sessionKey)
            continue;
        if (watch.phase === "ready" || watch.phase === "held"
            || (!watch.nativeHost && watch.phase === "watching" && readTerminalCompletion(watch.recordPath))) {
            watch.phase = "reported";
            watch.quiet = true;
            watch.completion = undefined;
            watch.pendingNote = undefined;
            saveClassicWatch(watch);
            continue;
        }
        // A native job still running at Stop remains the host's job. Drop only
        // the completion already queued on its way from the host.
        if (watch.nativeHost && watch.phase === "watching" && watch.view
            && nativeShellView(watch.view.recordPath)?.final) {
            watch.phase = "reported";
            watch.quiet = true;
        }
    }
    s.awaiting.delete(sessionKey);
    for (const [callId, tracked] of s.awaitCalls) {
        if (tracked.sessionKey === sessionKey)
            s.awaitCalls.delete(callId);
    }
}
export function watchManagedShell(input) {
    const s = store();
    const key = watchKey(input.sessionKey, input.shellId);
    const existing = s.watches.get(key);
    if (existing?.phase === "reported")
        return;
    if (existing?.phase === "watching" || existing?.phase === "ready" || existing?.phase === "held")
        return;
    const watch = { ...input, phase: "watching" };
    s.watches.set(key, watch);
    saveClassicWatch(watch);
    trimWatches(s);
    if (canPoll(s, watch))
        ensureTimer(s);
}
/**
 * Track a native OpenCode 2.x backgrounded shell so host `<background-result>`
 * notices can be filtered (#150). Does not start the terminal-file poller.
 */
export function trackNativeShellNotice(input) {
    if (!input.sessionKey || !Number.isSafeInteger(input.shellId) || input.shellId < 1)
        return;
    const s = store();
    const key = watchKey(input.sessionKey, input.shellId);
    const existing = s.watches.get(key);
    if (existing?.phase === "reported")
        return;
    if (existing && !existing.nativeHost)
        return;
    if (existing?.phase === "watching" || existing?.phase === "ready" || existing?.phase === "held") {
        if (input.hostShellId && !existing.hostShellId)
            existing.hostShellId = input.hostShellId;
        if (input.view)
            existing.view = input.view;
        return;
    }
    s.watches.set(key, {
        sessionKey: input.sessionKey,
        shellId: input.shellId,
        command: input.command,
        recordPath: "native",
        ...(input.hostShellId ? { hostShellId: input.hostShellId } : {}),
        phase: "watching",
        nativeHost: true,
        ...(input.view ? { view: input.view } : {}),
    });
    trimWatches(s);
}
function hostShellIdFromNote(note) {
    const body = hostNoteBody(note);
    if (!isBackgroundResultHostNote(body))
        return undefined;
    // The host emits kind, id and state before the raw command attribute.
    return /^<background-result kind="shell" id="([^"\r\n]+)" state="(?:completed|cancelled|error)"/.exec(body)?.[1];
}
function nativeWatchForNote(sessionKey, note) {
    const hostId = hostShellIdFromNote(note);
    return hostId === undefined ? undefined : [...store().watches.values()].find((entry) => entry.sessionKey === sessionKey && entry.nativeHost && entry.hostShellId === hostId);
}
/**
 * Whether an idle session can take this notice without a model turn: "drop"
 * when the model needs nothing more, "defer" when it can wait for the next
 * message because the session's own command killed the shell.
 */
export function quietShellNotice(sessionKey, note) {
    const watch = nativeWatchForNote(sessionKey, note);
    if (!watch)
        return undefined;
    if (watch.phase === "reported")
        return watch.quiet ? "drop" : undefined;
    const final = watch.view && nativeShellView(watch.view.recordPath)?.final;
    // OpenCode reports a signal as an exit without a code; a shell adds 128 to its number.
    if (watch.phase !== "watching" || final?.status !== "exited" || (final.exit !== undefined && final.exit <= 128))
        return undefined;
    return killedBySession(sessionKey, final.endedAt) ? "defer" : undefined;
}
/** Count a deferred notice as reported; the caller keeps its text. */
export function deferShellNotice(sessionKey, note) {
    const watch = nativeWatchForNote(sessionKey, note);
    if (!watch)
        return;
    watch.phase = "reported";
    watch.quiet = true;
}
/**
 * Apply #150 one-report / AwaitShell-final / Stop rules to host-emitted
 * background-result notes for tracked native shells. Untracked notes pass.
 * Allowed notices are marked reported so duplicates are suppressed.
 * A caller saving deferred notes with the summary owns their next delivery.
 */
export function filterHostBackgroundResultNotes(sessionKey, notes, options) {
    if (!sessionKey || notes.length === 0)
        return [...notes];
    const s = store();
    const out = [];
    for (const note of notes) {
        const watch = nativeWatchForNote(sessionKey, note);
        if (!watch) {
            out.push(note);
            continue;
        }
        if (watch.phase === "reported")
            continue;
        const awaiting = s.awaiting.get(sessionKey)?.has(watch.shellId);
        if (awaiting || (!options?.deferToNextTurn && s.compacting.has(sessionKey))) {
            watch.pendingNote = note;
            watch.phase = awaiting ? "held" : "ready";
            continue;
        }
        watch.phase = "reported";
        watch.completion = undefined;
        watch.pendingNote = undefined;
        out.push(note);
    }
    return out;
}
/** An adopted history import already reported these exact host notices. */
export function reportImportedShellNotices(sessionKey, notes) {
    for (const note of notes) {
        const watch = nativeWatchForNote(sessionKey, note);
        if (!watch || watch.phase === "reported")
            continue;
        watch.phase = "reported";
        watch.quiet = true;
        watch.pendingNote = undefined;
        watch.completion = undefined;
    }
}
function trimWatches(s) {
    if (s.watches.size <= MAX_WATCHES)
        return;
    for (const [key, watch] of s.watches) {
        if (watch.phase === "reported")
            s.watches.delete(key);
        if (s.watches.size <= MAX_WATCHES)
            break;
    }
}
function ensureTimer(s) {
    if (s.timer)
        return;
    s.timer = setInterval(() => {
        pollCompletions();
    }, POLL_MS);
    s.timer.unref?.();
}
function canPoll(s, watch) {
    return !watch.nativeHost && !!watch.recordPath && (!watch.classicCacheDir || s.idleDeliverers.size > 0);
}
function stopTimerIfIdle(s) {
    if ([...s.watches.values()].some((watch) => watch.phase === "watching" && canPoll(s, watch)))
        return;
    if (!s.timer)
        return;
    clearInterval(s.timer);
    s.timer = undefined;
}
/** Read a terminal record's completion footer; undefined while still running. */
export function readTerminalCompletion(recordPath) {
    let fd;
    try {
        fd = fs.openSync(recordPath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    }
    catch {
        return undefined;
    }
    try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.nlink !== 1)
            return undefined;
        const tailLen = Math.min(stat.size, 64 * 1024);
        const tail = Buffer.alloc(tailLen);
        fs.readSync(fd, tail, 0, tailLen, Math.max(0, stat.size - tailLen));
        const text = tail.toString("utf8");
        const footer = /\n---\nexit_code: ([^\n]+)\n(?:elapsed_ms: ([^\n]+)\n)?ended_at: ([^\n]+)\n(?:termination: timeout\n)?(?:output_storage_failed: true\n)?---\n$/.exec(text);
        if (!footer)
            return undefined;
        const header = readTerminalHeader(fd, stat.size);
        if (!header)
            return undefined;
        const statusMatch = /\nstatus: (\S+)/.exec(header);
        const status = statusMatch?.[1]?.trim();
        if (status !== "succeeded" && status !== "failed" && status !== "aborted")
            return undefined;
        const exitCode = footer[1].trim();
        const timedOut = footer[0].includes("\ntermination: timeout\n");
        const state = timedOut ? "error" :
            status === "aborted" || exitCode === "unknown" ? "cancelled"
                : status === "succeeded" && (exitCode === "0" || exitCode === "") ? "completed"
                    : "error";
        const bodyStart = header.indexOf("\n---\n");
        let output = "";
        if (bodyStart >= 0 && stat.size > bodyStart + 5) {
            const outStart = bodyStart + 5;
            const outEnd = Math.max(outStart, stat.size - Buffer.byteLength(footer[0]));
            const outLen = Math.min(outEnd - outStart, OUTPUT_TAIL_CHARS + 1);
            if (outLen > 0) {
                const outBuf = Buffer.alloc(outLen);
                fs.readSync(fd, outBuf, 0, outLen, Math.max(outStart, outEnd - outLen));
                output = outBuf.toString("utf8");
                if (outEnd - outStart > OUTPUT_TAIL_CHARS) {
                    output = `…\n${output.slice(-(OUTPUT_TAIL_CHARS - 2))}`;
                }
            }
        }
        const lines = [
            output.trimEnd() || "(no output)",
            `Record: ${recordPath}`,
            `Exit code: ${exitCode}`,
            timedOut ? "Reason: hard timeout" : undefined,
            footer[2] ? `Elapsed: ${footer[2].trim()} ms` : undefined,
            footer[3] ? `Ended at: ${footer[3].trim()}` : undefined,
        ].filter((line) => !!line);
        return {
            state,
            exitCode,
            ...(footer[2] ? { elapsedMs: footer[2].trim() } : {}),
            ...(footer[3] ? { endedAt: footer[3].trim() } : {}),
            outputTail: lines.join("\n\n"),
        };
    }
    catch (error) {
        trace(`shell-completion: read failed ${path.basename(recordPath)}: ${error instanceof Error ? error.message : error}`);
        return undefined;
    }
    finally {
        fs.closeSync(fd);
    }
}
function pollCompletions() {
    const s = store();
    const sessions = new Set();
    for (const watch of s.watches.values()) {
        if (watch.phase !== "watching")
            continue;
        // Native host notices are filtered, never polled from a terminal file.
        if (!canPoll(s, watch))
            continue;
        if (!fs.existsSync(watch.recordPath)) {
            s.watches.delete(watchKey(watch.sessionKey, watch.shellId));
            continue;
        }
        finalizeLostTerminal(watch.recordPath);
        const completion = readTerminalCompletion(watch.recordPath);
        if (!completion)
            continue;
        watch.completion = completion;
        const awaiting = s.awaiting.get(watch.sessionKey)?.has(watch.shellId);
        watch.phase = awaiting ? "held" : "ready";
        sessions.add(watch.sessionKey);
    }
    stopTimerIfIdle(s);
    for (const sessionKey of sessions) {
        if (s.compacting.has(sessionKey))
            continue;
        if ([...s.watches.values()].some((watch) => watch.sessionKey === sessionKey && watch.phase === "ready")) {
            s.onReady?.(sessionKey);
        }
    }
}
/**
 * Consume ready completion notes for a session. No-op while that session is
 * compacting; the watcher re-notifies when compaction ends.
 */
export function takeReadyShellCompletionNotes(sessionKey) {
    const s = store();
    if (s.compacting.has(sessionKey))
        return [];
    const ready = [...s.watches.values()].filter((watch) => watch.sessionKey === sessionKey
        && watch.phase === "ready"
        && (watch.completion || watch.pendingNote));
    if (ready.length === 0)
        return [];
    const notes = ready.map((watch) => watch.pendingNote ?? formatShellCompletionNote({
        shellId: String(watch.shellId),
        command: watch.command,
        state: watch.completion.state,
        text: watch.completion.outputTail,
    }));
    for (const watch of ready) {
        watch.quiet = watch.completion && endedBySessionKill(watch) || undefined;
        watch.phase = "reported";
        watch.completion = undefined;
        watch.pendingNote = undefined;
    }
    return notes;
}
function endedBySessionKill(watch) {
    const { state, exitCode, endedAt } = watch.completion;
    if (state === "completed" || !endedAt || !(exitCode === "unknown" || Number(exitCode) > 128))
        return false;
    return killedBySession(watch.sessionKey, Date.parse(endedAt));
}
/** A taken classic completion that need not wake an idle session. */
export function isQuietClassicNote(sessionKey, note) {
    const id = Number(hostShellIdFromNote(note));
    const watch = Number.isSafeInteger(id) ? store().watches.get(watchKey(sessionKey, id)) : undefined;
    return !!watch && !watch.nativeHost && watch.phase === "reported" && !!watch.quiet;
}
/** Persist consumption only when the host accepted the note, Cursor held it, or Stop discarded it. */
export function acknowledgeClassicShellNotes(sessionKey, notes) {
    for (const note of notes) {
        const hostId = hostShellIdFromNote(note);
        if (!hostId || !/^[1-9]\d{0,9}$/.test(hostId))
            continue;
        const watch = store().watches.get(watchKey(sessionKey, Number(hostId)));
        if (watch?.phase === "reported" && !watch.nativeHost)
            saveClassicWatch(watch);
    }
}
/** @returns true when an idle deliverer accepted the note. */
export async function deliverIdleShellCompletions(sessionKey, notes) {
    const deliver = [...store().idleDeliverers.values()].at(-1);
    if (!deliver || notes.length === 0)
        return false;
    await deliver(sessionKey, notes);
    acknowledgeClassicShellNotes(sessionKey, notes);
    return true;
}
export function encodeShellCompletions(sessionKey) {
    const watches = [...store().watches.values()].filter((watch) => watch.sessionKey === sessionKey);
    if (!watches.length)
        return undefined;
    const payload = {
        watches: watches.map(({ sessionKey: _sessionKey, view, ...watch }) => ({
            ...watch,
            phase: watch.phase === "held" ? "ready" : watch.phase,
            ...(view ? { view: nativeShellView(view.recordPath) ?? view } : {}),
        })),
    };
    return JSON.stringify(payload);
}
export function restoreShellCompletions(sessionKey, blob) {
    if (!blob)
        return;
    let parsed;
    try {
        parsed = JSON.parse(blob);
    }
    catch {
        return;
    }
    if (!Array.isArray(parsed?.watches))
        return;
    const s = store();
    for (const entry of parsed.watches) {
        if (!entry || !Number.isSafeInteger(entry.shellId) || entry.shellId < 1)
            continue;
        if (typeof entry.recordPath !== "string" || !entry.recordPath)
            continue;
        const key = watchKey(sessionKey, entry.shellId);
        const current = s.watches.get(key);
        if (current && !(entry.classicCacheDir && entry.phase === "reported" && !current.nativeHost))
            continue;
        const view = entry.view;
        if (view?.sessionKey === sessionKey && view.hostShellId === entry.hostShellId
            && view.shellId === entry.shellId && typeof view.recordPath === "string"
            && path.basename(view.recordPath) === `${entry.shellId}.txt`
            && path.isAbsolute(view.recordPath) && typeof view.outputFile === "string"
            && path.isAbsolute(view.outputFile))
            restoreNativeShellView(view);
        const phase = entry.phase === "reported" ? "reported"
            : entry.phase === "ready" || entry.completion ? "ready"
                : "watching";
        s.watches.set(key, {
            sessionKey,
            shellId: entry.shellId,
            command: typeof entry.command === "string" ? entry.command : "",
            recordPath: entry.recordPath,
            phase,
            ...(entry.completion ? { completion: entry.completion } : {}),
            ...(typeof entry.hostShellId === "string" ? { hostShellId: entry.hostShellId } : {}),
            ...(entry.nativeHost ? { nativeHost: true } : {}),
            ...(typeof entry.pendingNote === "string" ? { pendingNote: entry.pendingNote } : {}),
            ...(view && nativeShellView(view.recordPath) ? { view } : {}),
            ...(typeof entry.classicCacheDir === "string" ? { classicCacheDir: entry.classicCacheDir } : {}),
            ...(entry.quiet === true ? { quiet: true } : {}),
        });
    }
    trimWatches(s);
    if ([...s.watches.values()].some((watch) => watch.sessionKey === sessionKey && watch.phase === "watching" && canPoll(s, watch))) {
        ensureTimer(s);
    }
    // Re-scan watching records that may have finished while the server was down.
    pollCompletions();
    if (!s.compacting.has(sessionKey) && [...s.watches.values()].some((watch) => watch.sessionKey === sessionKey && watch.phase === "ready"))
        s.onReady?.(sessionKey);
}
export function forgetShellCompletions(sessionKey) {
    const s = store();
    dropQueuedShellCompletions(sessionKey);
    for (const [key, watch] of s.watches) {
        if (watch.sessionKey !== sessionKey)
            continue;
        watch.phase = "reported";
        saveClassicWatch(watch);
        s.watches.delete(key);
    }
    stopTimerIfIdle(s);
}
export function listShellCompletionsForTests(sessionKey) {
    return [...store().watches.values()].filter((watch) => !sessionKey || watch.sessionKey === sessionKey);
}
export function resetShellCompletionsForTests() {
    const s = store();
    s.watches.clear();
    killCalls.clear();
    s.awaiting.clear();
    s.awaitCalls.clear();
    s.compacting.clear();
    if (s.timer)
        clearInterval(s.timer);
    s.timer = undefined;
    s.idleDeliverers.clear();
    s.onReady = undefined;
}
export function shellIdFromTerminalPath(filePath) {
    const id = Number(path.basename(filePath, ".txt"));
    return Number.isSafeInteger(id) && id >= 1 ? id : undefined;
}
