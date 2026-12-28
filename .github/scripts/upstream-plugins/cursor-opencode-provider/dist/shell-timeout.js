import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname as pathDirectory, join, resolve } from "node:path";
import { payloadShellLines, releaseUnstartedTerminal, START_IN_OWN_GROUP, TIMEOUT_EXIT_CODE } from "./terminal-runner.js";
import { processShared } from "./process-shared.js";
import { nativeShellNumber, registerNativeBackgroundedShell } from "./shell-native.js";
import { beginShellKillCall, endShellKillCall, trackNativeShellNotice, watchManagedShell } from "./shell-completion.js";
/** Cursor agent.v1 TimeoutBehavior enum values. */
export const CURSOR_TIMEOUT_CANCEL = 1;
export const CURSOR_TIMEOUT_BACKGROUND = 2;
const MAX_TRACKED_SHELL_CALLS = 512;
const OPENCODE_TIMEOUT_GRACE_MS = 15_000;
const POLL_INTERVAL_MS = 100;
/** Past the window, a hard-timed-out command gets the watchdog's 3 s TERM grace plus load slack. */
const TIMEOUT_SETTLE_MS = 8_000;
const BACKGROUND_MARKER = "__CURSOR_SHELL_BACKGROUND__";
const EXIT_MARKER = "__CURSOR_SHELL_EXIT__";
const TIMEOUT_MARKER = "__CURSOR_SHELL_TIMEOUT__";
/** Beside a native deadline wrapper once it stopped its command. */
const TIMED_OUT_FILE = "timed-out";
/** Private marker for Cursor `background_shell_spawn_args` detach wrappers. */
export const BACKGROUND_SHELL_MARKER = "__CURSOR_BACKGROUND_SHELL__";
// Native plugin and SDK entrypoints can live in separate module graphs.
const policies = processShared("shell-policies.v1", () => new Map());
const outcomes = processShared("shell-outcomes.v1", () => new Map());
const failures = processShared("shell-failures.v1", () => new Map());
/** callIDs that need shell.env injectors or a direct-command fallback. */
const pendingEnvWraps = processShared("shell-pending-env.v1", () => new Set());
const activeEnvWraps = processShared("shell-active-env.v1", () => new Map());
const createGate = processShared("shell-create-gate.v2", () => new Map());
/**
 * The `execute.before` event of each armed call. OpenCode creates the shell
 * from `event.input` after every hook ran, so its current command is the one
 * the call's create carries, even when a later hook rewrote it.
 */
const armedCalls = processShared("shell-create-calls.v1", () => new Map());
const shellConfiguration = processShared("shell-configuration.v1", () => ({
    defaultShell: undefined,
    directories: new Map(),
}));
const configuredShells = shellConfiguration.directories;
/**
 * Serialize OpenCode 2 shell creates onto their owning tool call. Call from
 * `execute.before` after `prepareCursorShellArgs`, passing the hook event the
 * host later executes. Every call arms, so an ordinary call cannot take a
 * wrapped call's adapter; `prepareCursorShellCreate` releases the holder at
 * its create. Only a create whose command a `create.before` hook rewrote
 * cannot be attributed; that call keeps its own command's lane until
 * `execute.after` or its failure.
 */
export async function armCursorShellCreate(toolCallId, call) {
    if (process.platform === "win32")
        return;
    const command = callCommand(call);
    if (command === undefined)
        return;
    armedCalls.set(toolCallId, call);
    const lane = createGate.get(command);
    if (!lane) {
        createGate.set(command, { lockedBy: toolCallId, waiters: [] });
        return;
    }
    try {
        await new Promise((resolve, reject) => {
            lane.waiters.push({ id: toolCallId, resolve, reject });
        });
    }
    catch {
        // resetCursorShellCalls cancelled this waiter.
    }
}
/** Release a create-before arm when the call is claimed, fails, or finishes. */
export function disarmCursorShellCreate(toolCallId) {
    armedCalls.delete(toolCallId);
    for (const [command, lane] of createGate) {
        lane.waiters = lane.waiters.filter((waiter) => waiter.id !== toolCallId);
        if (lane.lockedBy !== toolCallId)
            continue;
        const next = lane.waiters.shift();
        if (!next) {
            createGate.delete(command);
            continue;
        }
        // Hand over before the waiter resumes, so releasing it in between still
        // passes the lane on.
        lane.lockedBy = next.id;
        next.resolve();
    }
}
function callCommand(call) {
    const input = call?.input;
    if (typeof input !== "object" || input === null)
        return undefined;
    const command = input.command;
    return typeof command === "string" ? command : undefined;
}
/** Track OpenCode's configured shell from the classic config hook. */
export function setCursorShellPath(shell, directory) {
    const selected = shell?.trim() || undefined;
    if (!directory) {
        shellConfiguration.defaultShell = selected;
        return;
    }
    const root = canonicalDirectory(directory);
    configuredShells.delete(root);
    configuredShells.set(root, selected);
    while (configuredShells.size > 512)
        configuredShells.delete(configuredShells.keys().next().value);
}
function executableOnPath(name) {
    for (const dir of (process.env.PATH ?? "").split(delimiter)) {
        if (dir && existsSync(join(dir, name)))
            return true;
    }
    return false;
}
/** The executable selected by native OpenCode config, with its POSIX fallback. */
export function resolveCursorShellPath(shell, directory) {
    const root = directory && canonicalDirectory(directory);
    const configured = root && configuredShells.has(root) ? configuredShells.get(root) : shellConfiguration.defaultShell;
    shell ??= configured ?? process.env.SHELL;
    const name = shell ? basename(shell).toLowerCase() : "";
    if (shell && name !== "fish" && name !== "nu") {
        if (shell.includes("/")) {
            try {
                if (statSync(shell).isFile())
                    return shell;
            }
            catch { /* native fallback */ }
        }
        else {
            for (const dir of (process.env.PATH ?? "").split(delimiter)) {
                if (dir && existsSync(join(dir, shell)))
                    return join(dir, shell);
            }
        }
    }
    if (process.platform === "darwin")
        return "/bin/zsh";
    for (const dir of (process.env.PATH ?? "").split(delimiter)) {
        if (dir && existsSync(join(dir, "bash")))
            return join(dir, "bash");
    }
    return "/bin/sh";
}
/**
 * Mirror the relevant part of OpenCode Shell.acceptable(): fish/nu are denied,
 * then POSIX falls back to bash when installed and `/bin/sh` otherwise.
 */
export function resolveCursorShellKind(shell = shellConfiguration.defaultShell ?? process.env.SHELL) {
    let name = shell ? basename(shell).toLowerCase().replace(/\.exe$/, "") : "";
    if (name === "fish" || name === "nu" || !name) {
        name = executableOnPath("bash") ? "bash" : "sh";
    }
    if (name === "bash" || name === "zsh" || name === "sh" || name === "dash")
        return name;
    return "other";
}
function remember(map, key, value, onEvict) {
    map.delete(key);
    map.set(key, value);
    while (map.size > MAX_TRACKED_SHELL_CALLS) {
        const oldest = map.keys().next().value;
        if (!oldest)
            break;
        const evicted = map.get(oldest);
        map.delete(oldest);
        if (evicted !== undefined && onEvict)
            onEvict(evicted);
    }
}
function finiteNonNegative(value) {
    const n = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(n) || n < 0)
        return undefined;
    return Math.floor(n);
}
export function shellPolicyFromMetadata(metadata) {
    if (!metadata)
        return undefined;
    const managed = {
        ...(typeof metadata.classic_watch_cache === "string" ? { classicWatchCacheDir: metadata.classic_watch_cache } : {}),
        ...(typeof metadata.description === "string" ? { description: metadata.description } : {}),
        ...(typeof metadata.managed_terminal_file === "string" ? { managedTerminalFile: metadata.managed_terminal_file } : {}),
        ...(typeof metadata.managed_command === "string" ? { managedCommand: metadata.managed_command } : {}),
        ...(typeof metadata.managed_job_directory === "string" ? { managedJobDirectory: metadata.managed_job_directory } : {}),
        ...(typeof metadata.managed_shell_path === "string" ? { shellPath: metadata.managed_shell_path } : {}),
    };
    const hardTimeoutMs = finiteNonNegative(metadata.hard_timeout_ms);
    const nativeOpenCode2 = metadata.native_opencode2 === true;
    // The model called the host shell directly over MCP with `background: true`;
    // its numeric id must still resolve for AwaitShell.
    const mcpShell = metadata.mcp_shell === true;
    const terminalsFolder = typeof metadata.terminals_folder === "string" ? metadata.terminals_folder : undefined;
    const sessionKey = typeof metadata.session_key === "string" ? metadata.session_key : undefined;
    if (metadata.background_shell_spawn === true) {
        return {
            command: typeof metadata.command === "string" ? metadata.command : "",
            workingDirectory: typeof metadata.working_directory === "string" ? metadata.working_directory : "",
            timeoutMs: 0,
            timeoutBehavior: 0,
            backgroundSpawn: true,
            ...(nativeOpenCode2 ? { nativeOpenCode2: true } : {}),
            ...(terminalsFolder ? { terminalsFolder } : {}),
            ...(sessionKey ? { sessionKey } : {}),
            ...(hardTimeoutMs !== undefined && hardTimeoutMs > 0 ? { hardTimeoutMs } : {}),
            ...managed,
        };
    }
    if (metadata.shell_stream !== true && !mcpShell)
        return undefined;
    const timeoutMs = finiteNonNegative(metadata.timeout_ms) ?? 30_000;
    const timeoutBehavior = finiteNonNegative(metadata.timeout_behavior) ?? 0;
    return {
        command: typeof metadata.command === "string" ? metadata.command : "",
        workingDirectory: typeof metadata.working_directory === "string" ? metadata.working_directory : "",
        timeoutMs,
        timeoutBehavior,
        ...(nativeOpenCode2 ? { nativeOpenCode2: true } : {}),
        ...(mcpShell ? { mcpShell: true } : {}),
        ...(terminalsFolder ? { terminalsFolder } : {}),
        ...(sessionKey ? { sessionKey } : {}),
        ...(hardTimeoutMs !== undefined && hardTimeoutMs > 0 ? { hardTimeoutMs } : {}),
        ...managed,
    };
}
/** Register a Cursor shell request before OpenCode executes its emitted tool call. */
export function registerCursorShellCall(toolCallId, metadata) {
    const policy = shellPolicyFromMetadata(metadata);
    if (!policy || !toolCallId.startsWith("cursor_"))
        return;
    // A call evicted before the host ran it must not keep its reserved record.
    remember(policies, toolCallId, policy, (evicted) => releaseUnstartedTerminal(evicted.managedJobDirectory));
}
function shellQuote(value) {
    return `'${value.replace(/'/g, `'\\''`)}'`;
}
/**
 * F11 / soft-background helper.
 *
 * Run a Cursor soft-background command for its foreground window, then leave
 * it detached (`nohup`) if still alive. The sentinel is removed by the after
 * hook before OpenCode stores/renders the result.
 *
 * This approximates Cursor's TIMEOUT_BACKGROUND semantics through OpenCode's
 * foreground-only bash tool. Residual: after OpenCode returns, the child (and
 * optional hard-timeout watchdog) may still be running; this provider does not
 * reap leftover processes — cleanup is left to the user / OS.
 */
export function buildSoftBackgroundCommand(policy) {
    const polls = Math.ceil(policy.timeoutMs / POLL_INTERVAL_MS);
    const hardPolls = policy.hardTimeoutMs !== undefined
        ? Math.max(1, Math.ceil(policy.hardTimeoutMs / POLL_INTERVAL_MS))
        : undefined;
    const lines = [
        ...payloadShellLines("cursor_payload_shell", policy.shellPath ?? resolveCursorShellPath()),
        'cursor_shell_log="$(mktemp "${TMPDIR:-/tmp}/cursor-opencode-shell.XXXXXX")" || exit 1',
        // Stays in this launcher's process group, so Stop during the window stops it.
        `nohup "$cursor_payload_shell" "$@" -c ${shellQuote(policy.command)} >"$cursor_shell_log" 2>&1 </dev/null &`,
        "cursor_shell_pid=$!",
    ];
    if (hardPolls !== undefined) {
        lines.push('cursor_shell_status="$(mktemp "${TMPDIR:-/tmp}/cursor-opencode-shell-status.XXXXXX")" || exit 1', `nohup sh -c 'cursor_hard_poll=0; while [ "$cursor_hard_poll" -lt "$1" ] && kill -0 "$2" 2>/dev/null; do sleep ${POLL_INTERVAL_MS / 1000}; cursor_hard_poll=$((cursor_hard_poll + 1)); done; if kill -0 "$2" 2>/dev/null; then printf timeout >"$3"; kill -TERM "$2" 2>/dev/null; sleep 3; kill -KILL "$2" 2>/dev/null; fi' cursor-shell-watchdog ${hardPolls} "$cursor_shell_pid" "$cursor_shell_status" >/dev/null 2>&1 </dev/null &`, "cursor_shell_watchdog_pid=$!");
    }
    else {
        lines.push('cursor_shell_status=""', 'cursor_shell_watchdog_pid=""');
    }
    lines.push(
    // Avoid interactive job-control noise ("Terminated: 15 …") when we later
    // reap the watchdog; that text can otherwise land after our private marker
    // and leak into OpenCode's bash UI.
    "set +m 2>/dev/null || true", 
    // The payload stays a job so `wait` can return its status (bash discards
    // a disowned job's). From here this shell's stderr carries only job
    // notices; the payload and watchdog already write elsewhere.
    "exec 2>/dev/null", 'if [ -n "$cursor_shell_watchdog_pid" ]; then disown "$cursor_shell_watchdog_pid" 2>/dev/null || true; fi', 'cursor_shell_timed_out() { [ -n "$cursor_shell_status" ] && [ "$(cat "$cursor_shell_status" 2>/dev/null)" = timeout ]; }', "cursor_shell_poll=0", `while [ "$cursor_shell_poll" -lt ${polls} ] && kill -0 "$cursor_shell_pid" 2>/dev/null; do`, `  sleep ${POLL_INTERVAL_MS / 1000}`, "  cursor_shell_poll=$((cursor_shell_poll + 1))", "done", 'if kill -0 "$cursor_shell_pid" 2>/dev/null; then', "  if ! cursor_shell_timed_out; then", '    cat "$cursor_shell_log"', `    printf '\n${BACKGROUND_MARKER}%s:%s\n' "$cursor_shell_pid" "$cursor_shell_log"`, "    exit 0", "  fi", 
    // A hard-timed-out command is being stopped, not running on: never hand
    // it off. Give the watchdog's KILL a bounded time to land.
    "  cursor_shell_poll=0", `  while [ "$cursor_shell_poll" -lt ${Math.ceil(TIMEOUT_SETTLE_MS / POLL_INTERVAL_MS)} ] && kill -0 "$cursor_shell_pid" 2>/dev/null; do`, `    sleep ${POLL_INTERVAL_MS / 1000}`, "    cursor_shell_poll=$((cursor_shell_poll + 1))", "  done", "fi", 'cat "$cursor_shell_log"', "if cursor_shell_timed_out; then", 
    // Stop the watchdog once the payload has exited, so its delayed KILL cannot
    // reach a reused PID; while the payload lives, that KILL is still due.
    '  if [ -n "$cursor_shell_watchdog_pid" ] && ! kill -0 "$cursor_shell_pid" 2>/dev/null; then kill "$cursor_shell_watchdog_pid" 2>/dev/null || true; wait "$cursor_shell_watchdog_pid" 2>/dev/null || true; fi', `  printf '\n${TIMEOUT_MARKER}%s\n' ${policy.hardTimeoutMs ?? policy.timeoutMs}`, `  cursor_shell_code=${TIMEOUT_EXIT_CODE}`, "else", 
    // Only an exited payload reaches here, so this wait cannot block.
    '  wait "$cursor_shell_pid" 2>/dev/null', "  cursor_shell_code=$?", '  if [ -n "$cursor_shell_watchdog_pid" ]; then kill "$cursor_shell_watchdog_pid" 2>/dev/null || true; wait "$cursor_shell_watchdog_pid" 2>/dev/null || true; fi', `  printf '\n${EXIT_MARKER}%s\n' "$cursor_shell_code"`, "fi", 'rm -f -- "$cursor_shell_log"', 'if [ -n "$cursor_shell_status" ]; then rm -f -- "$cursor_shell_status"; fi', 
    // The host records this status; the marker alone reaches only the live turn.
    'exit "$cursor_shell_code"');
    return lines.join("\n");
}
/**
 * F11 / background_shell_spawn_args helper.
 *
 * OpenCode's bash tool is foreground-only. Detach the requested command inside
 * that one foreground call (`nohup … &`) and print a private marker containing
 * the spawned PID and log path. With stdin and all output redirected, the host
 * shell can return immediately instead of retaining OpenCode's tool pipe.
 *
 * Residual: the detached child is not reaped by this provider after OpenCode
 * completes the tool call; cleanup is left to the user / OS.
 */
export function buildBackgroundShellCommand(command, shellPath) {
    return [
        ...payloadShellLines("cursor_payload_shell", shellPath ?? resolveCursorShellPath()),
        'bg_log="$(mktemp "${TMPDIR:-/tmp}/cursor-opencode-bg.XXXXXX")" || exit 1',
        // Nothing is left to cancel once the spawn returns: keep the command out
        // of the process group the host signals after this launcher exits.
        START_IN_OWN_GROUP,
        `cursor_own_group "$bg_log" "$cursor_payload_shell" "$@" -c ${shellQuote(command)}`,
        "bg_pid=$cursor_started",
        `printf '${BACKGROUND_SHELL_MARKER}%s:%s\\n' "$bg_pid" "$bg_log"`,
    ].join("\n");
}
/**
 * OpenCode 2.x cancel-on-timeout helper.
 *
 * The host backgrounds a foreground command at its timeout instead of killing
 * it. This wrapper owns Cursor's deadline: stop the payload at `timeoutMs` and
 * emit a private timeout sentinel. No soft handoff / BACKGROUND marker.
 */
export function buildCancelTimeoutCommand(policy) {
    const polls = Math.ceil(Math.max(0, policy.timeoutMs) / POLL_INTERVAL_MS);
    const settlePolls = Math.ceil(TIMEOUT_SETTLE_MS / POLL_INTERVAL_MS);
    return [
        ...payloadShellLines("cursor_payload_shell", policy.shellPath ?? resolveCursorShellPath()),
        'cursor_shell_log="$(mktemp "${TMPDIR:-/tmp}/cursor-opencode-shell.XXXXXX")" || exit 1',
        // Stays in this launcher's process group, so Stop during the window stops it.
        `nohup "$cursor_payload_shell" "$@" -c ${shellQuote(policy.command)} >"$cursor_shell_log" 2>&1 </dev/null &`,
        "cursor_shell_pid=$!",
        "set +m 2>/dev/null || true",
        "exec 2>/dev/null",
        "cursor_shell_poll=0",
        `while [ "$cursor_shell_poll" -lt ${polls} ] && kill -0 "$cursor_shell_pid" 2>/dev/null; do`,
        `  sleep ${POLL_INTERVAL_MS / 1000}`,
        "  cursor_shell_poll=$((cursor_shell_poll + 1))",
        "done",
        'if kill -0 "$cursor_shell_pid" 2>/dev/null; then',
        '  kill -TERM "$cursor_shell_pid" 2>/dev/null || true',
        "  cursor_shell_poll=0",
        `  while [ "$cursor_shell_poll" -lt ${settlePolls} ] && kill -0 "$cursor_shell_pid" 2>/dev/null; do`,
        `    sleep ${POLL_INTERVAL_MS / 1000}`,
        "    cursor_shell_poll=$((cursor_shell_poll + 1))",
        "  done",
        '  kill -KILL "$cursor_shell_pid" 2>/dev/null || true',
        '  wait "$cursor_shell_pid" 2>/dev/null || true',
        '  cat "$cursor_shell_log"',
        `  printf '\\n${TIMEOUT_MARKER}%s\\n' ${policy.timeoutMs}`,
        '  rm -f -- "$cursor_shell_log"',
        `  exit ${TIMEOUT_EXIT_CODE}`,
        "fi",
        'cat "$cursor_shell_log"',
        'wait "$cursor_shell_pid" 2>/dev/null',
        "cursor_shell_code=$?",
        `printf '\\n${EXIT_MARKER}%s\\n' "$cursor_shell_code"`,
        'rm -f -- "$cursor_shell_log"',
        'exit "$cursor_shell_code"',
    ].join("\n");
}
/**
 * OpenCode's POSIX shell owns the command's process group. Its process daemon
 * kills that group before reaping a failed leader. Keep the payload and timer
 * in that group so client Stop and a planned handoff still belong to OpenCode.
 *
 * The command can move to the background before it ends. OpenCode then shows
 * its output file and notice as they are, so this wrapper prints no private
 * marker: the host reports the exit code, and a file beside the wrapper says
 * that the deadline ended a foreground command.
 */
function buildNativeHardDeadlineCommand(policy, deadlineMs) {
    return [
        ...payloadShellLines("cursor_payload_shell", policy.shellPath ?? resolveCursorShellPath()),
        // The directory is gone once the command moved to the background.
        `cursor_timed_out="\${0%/*}/${TIMED_OUT_FILE}"`,
        `cursor_deadline_expired() { { printf 1 >"$cursor_timed_out"; } 2>/dev/null; printf '\n%s\n' '${timeoutNotice(deadlineMs)}'; exit ${TIMEOUT_EXIT_CODE}; }`,
        "trap cursor_deadline_expired USR1",
        'cursor_leader=$$',
        "(",
        '  cursor_sleep=""; cursor_stopping=0',
        // dash can return from kill while the sleeper is still running. Confirm it
        // stopped, and kill it if TERM left it alive, before the leader waits.
        "  cursor_stop_sleep() {",
        "    cursor_stopping=1",
        '    if [ -n "$cursor_sleep" ]; then',
        '      kill -TERM "$cursor_sleep" 2>/dev/null || true',
        "      cursor_stop_poll=0",
        '      while [ "$cursor_stop_poll" -lt 20 ] && kill -0 "$cursor_sleep" 2>/dev/null; do',
        "        cursor_stop_poll=$((cursor_stop_poll + 1))",
        "      done",
        '      if kill -0 "$cursor_sleep" 2>/dev/null; then kill -KILL "$cursor_sleep" 2>/dev/null || true; fi',
        '      wait "$cursor_sleep" 2>/dev/null || true',
        "    fi",
        "  }",
        "  trap cursor_stop_sleep TERM HUP INT",
        `  sleep ${deadlineMs / 1000} & cursor_sleep=$!`,
        '  if [ "$cursor_stopping" = 1 ]; then cursor_stop_sleep; exit 0; fi',
        '  wait "$cursor_sleep" && kill -USR1 "$cursor_leader" 2>/dev/null',
        ") &",
        "cursor_watchdog=$!",
        `"$cursor_payload_shell" "$@" -c ${shellQuote(policy.command)} &`,
        "cursor_payload=$!",
        'wait "$cursor_payload"',
        "cursor_result=$?",
        'kill -TERM "$cursor_watchdog" 2>/dev/null',
        'wait "$cursor_watchdog" 2>/dev/null',
        'exit "$cursor_result"',
    ].join("\n");
}
/**
 * OpenCode 2.x owns background jobs. A wrapper enforces only Cursor's hard
 * deadline, because the plugin context has no host job-stop API.
 */
function nativeDeadlineMs(policy) {
    if (policy.timeoutBehavior === CURSOR_TIMEOUT_CANCEL)
        return policy.timeoutMs;
    if (policy.timeoutBehavior === CURSOR_TIMEOUT_BACKGROUND && policy.timeoutMs > 0 && policy.hardTimeoutMs)
        return policy.hardTimeoutMs;
    return undefined;
}
function wrapperBodyForPolicy(policy) {
    if (policy.managedCommand)
        return policy.managedCommand;
    if (policy.nativeOpenCode2) {
        const deadline = nativeDeadlineMs(policy);
        return deadline === undefined ? undefined : buildNativeHardDeadlineCommand(policy, deadline);
    }
    // Classic 1.x fallback: no background jobs; wrappers own soft-bg and spawn.
    if (policy.backgroundSpawn)
        return buildBackgroundShellCommand(policy.command, policy.shellPath);
    if (policy.timeoutBehavior === CURSOR_TIMEOUT_BACKGROUND)
        return buildSoftBackgroundCommand(policy);
    if (policy.timeoutBehavior === CURSOR_TIMEOUT_CANCEL)
        return buildCancelTimeoutCommand(policy);
    return undefined;
}
/** OpenCode 2.x plugin paths that install a create.before / inline wrapper. */
function openCode2WrapPath(options) {
    return options.deferToShellHook === true || options.preferWrapperCommand === true;
}
/**
 * On Windows OpenCode 2.x keeps its own shell, command, timeout and
 * environment: the deadline adapter is a POSIX script, so nothing here can
 * enforce Cursor's deadline. The host's timeout is the only one, and it moves
 * a running command to the background instead of ending it.
 */
function hostOwnsDeadline(policy) {
    return policy?.nativeOpenCode2 === true && process.platform === "win32";
}
function needsShellWrap(policy, options) {
    if (hostOwnsDeadline(policy))
        return false;
    if (policy.nativeOpenCode2)
        return openCode2WrapPath(options) && nativeDeadlineMs(policy) !== undefined;
    if (policy.backgroundSpawn)
        return true;
    if (policy.timeoutBehavior === CURSOR_TIMEOUT_BACKGROUND)
        return true;
    // Classic OpenCode 1.x kills cancel-on-timeout itself; only 2.x needs a wrap.
    if (policy.timeoutBehavior === CURSOR_TIMEOUT_CANCEL)
        return openCode2WrapPath(options);
    return false;
}
function writeShellEnvInjector(wrapperBody, command, shellPath) {
    const dir = mkdtempSync(join(tmpdir(), "cursor-opencode-wrap-"));
    const wrapperPath = join(dir, "wrapper.sh");
    const bashEnvPath = join(dir, "bashenv.sh");
    const zshenvPath = join(dir, ".zshenv");
    writeFileSync(wrapperPath, `${wrapperBody}\n`, { mode: 0o700 });
    // Sourced by bash (BASH_ENV) or zsh (.zshenv via ZDOTDIR). `exec`
    // replaces the host shell before OpenCode's `-c <original>` body runs.
    const injector = [
        // The classic shell.env hook follows permission approval. If a later
        // plugin changed that command, never run the earlier policy snapshot.
        `if [ "\${BASH_EXECUTION_STRING:-\${ZSH_EXECUTION_STRING:-}}" != ${shellQuote(command)} ]; then`,
        "  unset BASH_ENV ZDOTDIR ENV CURSOR_OPENCODE_WRAP_ACTIVE",
        "  return 0",
        "fi",
        "unset BASH_ENV ZDOTDIR ENV CURSOR_OPENCODE_WRAP_ACTIVE",
        // The payload shell rides as an argument (`payloadShellLines`), never in
        // the environment the command and its children inherit.
        `exec /bin/sh ${shellQuote(wrapperPath)} ${shellQuote(shellPath ?? resolveCursorShellPath())}`,
        "",
    ].join("\n");
    writeFileSync(bashEnvPath, injector, { mode: 0o600 });
    writeFileSync(zshenvPath, injector, { mode: 0o600 });
    return {
        wrapperPath,
        env: {
            BASH_ENV: bashEnvPath,
            ZDOTDIR: dir,
        },
    };
}
function cleanupShellEnvWrap(wrap) {
    try {
        rmSync(pathDirectory(wrap.wrapperPath), { recursive: true, force: true });
    }
    catch { /* best effort */ }
}
function ensureShellEnvWrap(toolCallId, policy) {
    const existing = activeEnvWraps.get(toolCallId);
    if (existing)
        return existing;
    const wrapperBody = wrapperBodyForPolicy(policy);
    if (!wrapperBody)
        return undefined;
    const wrap = writeShellEnvInjector(wrapperBody, policy.command, policy.shellPath);
    remember(activeEnvWraps, toolCallId, wrap, cleanupShellEnvWrap);
    return wrap;
}
/**
 * Prepare OpenCode Bash args before execution when Cursor requested wrapping.
 *
 * bash/zsh source the shell.env injector, so the original command remains in
 * OpenCode's permission/UI state. sh/dash ignore those startup variables;
 * managed jobs expose the complete launcher and payload for host approval.
 *
 * background_shell_spawn may already contain the inline non-plugin fallback.
 * The classic hook replaces it with the original command (bash/zsh) or the
 * inline managed launcher (sh/dash), avoiding duplicate execution.
 */
export function prepareCursorShellArgs(toolCallId, args, options = {}) {
    const policy = policies.get(toolCallId);
    if (!policy)
        return;
    policy.shellPath = options.shellPath ?? policy.shellPath;
    beginShellKillCall(toolCallId, policy.sessionKey, policy.command);
    if (!needsShellWrap(policy, options))
        return;
    pendingEnvWraps.add(toolCallId);
    if (!policy.backgroundSpawn && !(policy.nativeOpenCode2 && policy.timeoutBehavior === CURSOR_TIMEOUT_BACKGROUND)) {
        // The wrapper returns just after Cursor's foreground window (or kill).
        // OpenCode's own timeout is only an outer safety net and must not win the race.
        args.timeout = Math.max(OPENCODE_TIMEOUT_GRACE_MS, policy.timeoutMs + OPENCODE_TIMEOUT_GRACE_MS);
    }
    if (options.deferToShellHook) {
        // OpenCode 2 selects the actual shell later. Keep the approved command
        // intact; its create hook installs an executable adapter, not a command.
        args.command = policy.command;
        return;
    }
    const shellKind = resolveCursorShellKind(policy.shellPath);
    // A host without the create hook cannot install an executable adapter.
    // Managed jobs then disclose their inline launcher for ordinary approval.
    const envInjectable = !options.preferWrapperCommand && (shellKind === "bash" || shellKind === "zsh");
    if (process.platform === "win32" || envInjectable) {
        // Native Windows PowerShell/cmd wrapping remains unsupported; do not emit
        // a POSIX /bin/sh command there. Git Bash still uses the env path above.
        args.command = policy.command;
        return;
    }
    const wrap = ensureShellEnvWrap(toolCallId, policy);
    if (wrap)
        args.command = policy.managedCommand ?? `exec /bin/sh ${shellQuote(wrap.wrapperPath)}`;
}
/** Restore the model-facing command in OpenCode's completed tool title. */
export function cursorShellOriginalCommand(toolCallId) {
    return policies.get(toolCallId)?.command || undefined;
}
/** Drop injector temp files for a finished/abandoned Cursor shell call. */
export function releaseCursorShellEnv(toolCallId) {
    endShellKillCall(toolCallId);
    disarmCursorShellCreate(toolCallId);
    pendingEnvWraps.delete(toolCallId);
    releaseUnstartedTerminal(policies.get(toolCallId)?.managedJobDirectory);
    const active = activeEnvWraps.get(toolCallId);
    if (!active)
        return;
    activeEnvWraps.delete(toolCallId);
    cleanupShellEnvWrap(active);
}
/**
 * Env vars for OpenCode's shell.env hook. bash/zsh execute the injector; the
 * same materialized wrapper backs the direct-command sh/dash fallback.
 */
export function cursorShellEnvForCall(toolCallId) {
    if (typeof toolCallId !== "string" || !toolCallId || !pendingEnvWraps.has(toolCallId))
        return undefined;
    const policy = policies.get(toolCallId);
    if (!policy)
        return undefined;
    const wrap = ensureShellEnvWrap(toolCallId, policy);
    if (!wrap)
        return undefined;
    pendingEnvWraps.delete(toolCallId);
    return wrap.env;
}
function canonicalDirectory(directory) {
    try {
        return realpathSync(directory);
    }
    catch {
        return resolve(directory);
    }
}
/**
 * OpenCode 2.5.1 calls create.before before its permission scanner, then
 * spawns the selected executable with [-c, command], or for zsh with
 * [+o, nomatch, -c, command] (`ShellSelect.args`). Preserve that command
 * and the shell basename the scanner uses. The adapter runs only after host
 * approval, and uses the host's selected executable and options for the
 * actual payload.
 * Sources at upstream v2.5.1: packages/core/src/shell.ts:960-985,
 * packages/core/src/tool/plugin/shell.ts:376-411 (`prepare`) and
 * packages/core/src/shell/select.ts:173-180 (`args`).
 */
export function prepareCursorShellCreate(event) {
    if (process.platform === "win32")
        return;
    // The lane holder whose call now carries this command owns the create.
    // Release it even when its adapter no longer matches (a later hook changed
    // the command or cwd): the create runs unwrapped and must not hold back
    // identical commands. Holders that hooks gave one command cannot be told
    // apart, so none of them is wrapped and each keeps its lane.
    const owners = [...createGate.values()].map((lane) => lane.lockedBy)
        .filter((id) => callCommand(armedCalls.get(id)) === event.command);
    if (owners.length > 1)
        return;
    const owner = owners[0];
    if (owner !== undefined)
        disarmCursorShellCreate(owner);
    if (owner !== undefined && !pendingEnvWraps.has(owner))
        return;
    for (const [id, policy] of policies) {
        if (!pendingEnvWraps.has(id) || policy.command !== event.command
            || (policy.workingDirectory && canonicalDirectory(policy.workingDirectory) !== canonicalDirectory(event.cwd)))
            continue;
        // Only its owner's create may take an armed call's wrap. Without an arm
        // (unit tests / non-plugin paths), keep single-match selection.
        if (owner !== undefined ? id !== owner : armedCalls.has(id))
            continue;
        const wrap = ensureShellEnvWrap(id, policy);
        if (!wrap)
            break;
        const directory = join(resolve(wrap.wrapperPath, ".."), "shell");
        mkdirSync(directory, { recursive: true, mode: 0o700 });
        const executable = join(directory, basename(event.shell));
        const script = [
            "#!/bin/sh",
            // The host runs `[option]... -c <command>`: zsh gets `+o nomatch` first
            // since OpenCode 2.2.7. Wrap only the approved command after `-o NAME` /
            // `+o NAME` pairs, and hand the wrapper this shell and those options so
            // the payload runs the argv the host would have run.
            "cursor_wraps() {",
            '  while [ "$#" -gt 2 ]; do',
            "    case $1 in -o|+o) ;; *) return 1 ;; esac",
            "    case $2 in [A-Za-z_]*) ;; *) return 1 ;; esac",
            "    case $2 in *[!A-Za-z0-9_]*) return 1 ;; esac",
            "    shift 2",
            "  done",
            `  [ "$#" -eq 2 ] && [ "$1" = -c ] && [ "$2" = ${shellQuote(event.command)} ]`,
            "}",
            'if cursor_wraps "$@"; then',
            // Keep the options: append all but the last two arguments, then drop
            // the originals. `for` reads the arguments it started with.
            "  cursor_count=$#",
            "  cursor_keep=$(($# - 2))",
            "  for cursor_arg do",
            '    [ "$cursor_keep" -gt 0 ] || break',
            '    set -- "$@" "$cursor_arg"',
            "    cursor_keep=$((cursor_keep - 1))",
            "  done",
            '  shift "$cursor_count"',
            `  exec /bin/sh ${shellQuote(wrap.wrapperPath)} ${shellQuote(event.shell)} "$@"`,
            "fi",
            // A later host hook changed the command: execute exactly what the host
            // approved instead of the provider's earlier command snapshot.
            `exec ${shellQuote(event.shell)} "$@"`,
            "",
        ].join("\n");
        writeFileSync(executable, script, { mode: 0o700 });
        event.shell = executable;
        pendingEnvWraps.delete(id);
        break;
    }
    // The owner's create ran, wrapped or not; no later create may take its wrap.
    if (owner !== undefined)
        pendingEnvWraps.delete(owner);
}
function withoutMarker(output, index) {
    // OpenCode appends two LFs before its native timeout envelope. Preserve the
    // payload, including whitespace-only output, and strip only its placeholder.
    const clean = output.slice(0, index).replace(/\n\n$/, "");
    return clean === "(no output)" ? "" : clean;
}
/** Our launchers append exactly one LF before their sentinel, even after CR. */
function withoutPrivateMarker(output, index) {
    return output.slice(0, index).replace(/\n$/, "");
}
function timeoutNotice(timeoutMs) {
    return `Timed out after ${timeoutMs}ms.`;
}
/**
 * OpenCode only stores/renders text (`output` / `metadata.output`). Private
 * markers become typed Cursor outcomes, but stripping them alone can leave a
 * blank or partial bash bubble that looks like success. Append a short
 * user-facing status so the UI explains background handoff / timeout.
 */
function formatShellOutcomeDisplay(clean, outcome) {
    let notice;
    if (outcome.kind === "backgrounded") {
        // A managed terminal has its own shell id and an output file to poll.
        const identity = outcome.outputFile
            ? `shell ${outcome.shellId}, pid ${outcome.pid}`
            : `pid ${outcome.pid}`;
        const output = outcome.outputFile ? ` Output: ${outcome.outputFile}` : "";
        notice = outcome.msToWait > 0
            ? `Still running in the background (${identity}) after ${outcome.msToWait}ms.${output}`
            : `Started in the background (${identity}).${output}`;
    }
    else if (outcome.kind === "timeout") {
        notice = timeoutNotice(outcome.timeoutMs);
    }
    if (!notice)
        return clean;
    if (!clean)
        return `${notice}\n`;
    return clean.endsWith("\n") ? `${clean}${notice}\n` : `${clean}\n${notice}\n`;
}
/**
 * Find the last private wrapper sentinel.
 *
 * Soft-background wrappers print the marker as the final intentional line, but
 * the host shell can still append job-control diagnostics afterwards (e.g.
 * "Terminated: 15 … nohup sh -c '…cursor-shell-watchdog…'"). Match the sentinel
 * on its own line and discard everything from that point to EOF.
 */
function lastPrivateMarker(output, marker, valuePattern) {
    const re = new RegExp(`(?:^|\\r?\\n)(${marker}${valuePattern})`, "g");
    let match;
    let last;
    while ((match = re.exec(output)) !== null) {
        if (match.index === undefined || match[1] === undefined)
            continue;
        const index = match[0].startsWith("\r\n")
            ? match.index + 2
            : match[0].startsWith("\n")
                ? match.index + 1
                : match.index;
        last = { index, values: match.slice(2) };
    }
    return last;
}
/**
 * Turn a stored timeout display back into OpenCode's own timeout block, so a
 * replayed result parses as the timeout it was after its saved outcome is gone.
 */
export function restoreOpenCodeTimeout(display, timeoutMs) {
    const notice = `${timeoutNotice(timeoutMs)}\n`;
    const progress = display.endsWith(notice) ? display.slice(0, -notice.length).replace(/\n$/, "") : display;
    return `${progress || "(no output)"}\n\n<shell_metadata>\nshell tool terminated command after exceeding timeout ${timeoutMs} ms.\n</shell_metadata>`;
}
/** The timeout recorded for a call whose result has not been consumed yet. */
export function cursorShellTimeoutMs(toolCallId) {
    const outcome = outcomes.get(toolCallId);
    return outcome?.kind === "timeout" ? outcome.timeoutMs : undefined;
}
function parseOpenCodeTimeout(output) {
    const closeTag = "</shell_metadata>";
    const closeAt = output.lastIndexOf(closeTag);
    if (closeAt === -1 || output.slice(closeAt + closeTag.length).trim() !== "")
        return undefined;
    const openAt = output.lastIndexOf("<shell_metadata>", closeAt);
    if (openAt < 0)
        return undefined;
    const header = /^<shell_metadata>\r?\nshell tool terminated command after exceeding timeout (\d+) ms\./;
    const match = header.exec(output.slice(openAt, closeAt));
    if (!match || match.index === undefined)
        return undefined;
    return { output: withoutMarker(output, openAt), timeoutMs: Number(match[1]) };
}
function parseSoftBackgroundOutcome(output, policy) {
    const background = lastPrivateMarker(output, BACKGROUND_MARKER, "(\\d+):(?:(\\d+):)?([^\\r\\n]+)");
    const timeout = lastPrivateMarker(output, TIMEOUT_MARKER, "(\\d+)");
    const exit = lastPrivateMarker(output, EXIT_MARKER, "(-?\\d+)");
    // The launcher appends the authoritative outcome after the command's
    // stdout. An earlier printed sentinel must not override that final marker.
    const finalIndex = Math.max(background?.index ?? -1, timeout?.index ?? -1, exit?.index ?? -1);
    if (background && background.index === finalIndex) {
        const shellId = Number(background.values[0]);
        const pid = Number(background.values[1] || shellId);
        if (Number.isSafeInteger(pid) && pid > 0 && pid <= 0xffff_ffff) {
            return {
                output: withoutPrivateMarker(output, background.index),
                outcome: {
                    kind: "backgrounded",
                    shellId,
                    pid,
                    command: policy?.command ?? "",
                    workingDirectory: policy?.workingDirectory ?? "",
                    msToWait: policy?.timeoutMs ?? 0,
                    reason: 1,
                    ...(background.values[1] && background.values[2] ? { outputFile: background.values[2] } : {}),
                },
            };
        }
    }
    if (timeout && timeout.index === finalIndex) {
        return {
            output: withoutPrivateMarker(output, timeout.index),
            outcome: { kind: "timeout", timeoutMs: Number(timeout.values[0]) },
        };
    }
    if (exit && exit.index === finalIndex) {
        return {
            output: withoutPrivateMarker(output, exit.index),
            outcome: { kind: "exit", code: Number(exit.values[0]) },
        };
    }
    return undefined;
}
function parseBackgroundSpawnOutcome(output, policy) {
    const match = lastPrivateMarker(output, BACKGROUND_SHELL_MARKER, "(\\d+):(?:(\\d+):)?([^\\r\\n]+)");
    if (!match)
        return undefined;
    const finished = lastPrivateMarker(output, "__CURSOR_SHELL_(?:BACKGROUND|TIMEOUT|EXIT)__", "[^\\r\\n]*");
    if (finished && finished.index > match.index)
        return undefined;
    const shellId = Number(match.values[0]);
    const pid = Number(match.values[1] || shellId);
    if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 0xffff_ffff)
        return undefined;
    return {
        output: withoutPrivateMarker(output, match.index),
        outcome: {
            kind: "backgrounded",
            shellId,
            pid,
            command: policy?.command ?? "",
            workingDirectory: policy?.workingDirectory ?? "",
            msToWait: 0,
            reason: 1,
            ...(match.values[1] && match.values[2] ? { outputFile: match.values[2] } : {}),
        },
    };
}
/** OpenCode 2.x host text when a foreground command is moved to the background. */
const HOST_BACKGROUND_HEADER = "Command moved to the background (shell ID:";
const HOST_BACKGROUND_TIMEOUT = /The command did not finish within its timeout of (\d+(?:\.\d+)?) seconds and was moved to the background/;
/** Interpret the header within one line: output can hold arbitrary whitespace and incomplete notices. */
function hasHostBackgroundNotice(output) {
    return output.split(/\r?\n/).some((line) => {
        if (!line.startsWith(HOST_BACKGROUND_HEADER))
            return false;
        const end = line.indexOf(")", HOST_BACKGROUND_HEADER.length);
        return end !== -1 && line.slice(HOST_BACKGROUND_HEADER.length, end).trim() !== "";
    });
}
/**
 * Handle, PID and output path come only from OpenCode's structured result
 * (`backgroundResult`, packages/core/src/tool/plugin/shell.ts, v2.5.1), which
 * always names the handle and path. The provider reads that path without a
 * host permission prompt, so it must never come from text: a command can print
 * a line shaped like the host notice.
 */
function hostBackgroundShellId(metadata) {
    const hostId = metadata?.shellID;
    if (typeof hostId !== "string")
        return undefined;
    if (hostId.startsWith("sh_"))
        return nativeShellNumber(hostId);
    const n = Number(/\d+/.exec(hostId)?.[0]);
    return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}
function hostBackgroundOutputFile(metadata) {
    const file = metadata?.fullOutputPath ?? metadata?.outputFile;
    return typeof file === "string" && file ? file : undefined;
}
function hostBackgroundTimeoutMs(text, policy) {
    const match = HOST_BACKGROUND_TIMEOUT.exec(text);
    if (!match?.[1])
        return undefined;
    const seconds = Number(match[1]);
    if (!Number.isFinite(seconds) || seconds < 0)
        return policy?.timeoutMs;
    return Math.round(seconds * 1000);
}
/**
 * OpenCode 2.x moved a command to the background. Cancel policies that hit
 * the host deadline become timeouts, except where the host's deadline is the
 * only one: that command still runs, so it keeps its job handle. Explicit
 * user / `background: true` moves stay backgrounded — never exit 0.
 */
function parseHostBackgroundOutcome(output, policy, metadata) {
    const runningMeta = metadata?.status === "running" && typeof metadata.shellID === "string";
    if (!runningMeta && (metadata?.exit !== undefined || typeof metadata?.shellID !== "string"))
        return undefined;
    if (!runningMeta && !hasHostBackgroundNotice(output))
        return undefined;
    const timeoutMs = hostBackgroundTimeoutMs(output, policy);
    const handedOff = hostOwnsDeadline(policy);
    if (!handedOff && policy?.timeoutBehavior === CURSOR_TIMEOUT_CANCEL && timeoutMs !== undefined) {
        return {
            // Keep host text so the model sees why the call ended; display adds the timeout notice.
            output,
            outcome: { kind: "timeout", timeoutMs },
        };
    }
    const shellId = hostBackgroundShellId(metadata);
    if (shellId === undefined)
        return undefined;
    const pid = finiteNonNegative(metadata?.pid) ?? 0;
    const outputFile = hostBackgroundOutputFile(metadata);
    const softMs = policy?.timeoutBehavior === CURSOR_TIMEOUT_BACKGROUND ? policy.timeoutMs
        : handedOff ? timeoutMs ?? 0 : 0;
    return {
        output,
        outcome: {
            kind: "backgrounded",
            shellId,
            pid,
            command: policy?.command ?? "",
            workingDirectory: policy?.workingDirectory ?? "",
            msToWait: softMs,
            reason: 1,
            ...(outputFile ? { outputFile } : {}),
        },
    };
}
/**
 * Merge OpenCode 2.x structured shell fields into the capture metadata bag
 * the after-hook already passes (`exit`, …).
 */
export function mergeShellCaptureMetadata(metadata, structured) {
    if (!metadata && !structured)
        return undefined;
    const merged = { ...metadata };
    if (!structured)
        return merged;
    for (const key of ["exit", "status", "shellID", "pid", "fullOutputPath", "outputFile", "truncated", "timeout", "wallTimeSeconds"]) {
        if (structured[key] !== undefined && merged[key] === undefined)
            merged[key] = structured[key];
    }
    return merged;
}
/**
 * Strip private wrapper sentinels / OpenCode timeout envelopes for display.
 * Does not record outcomes — use {@link captureCursorShellResult} for that.
 *
 * OpenCode 2.0 `Tool.Result.output` is structured (an object for shell), not
 * a string. Non-string input is returned unchanged so the 2.0 after-hook can
 * pass structured output through safely.
 */
export function sanitizeCursorShellDisplayOutput(output, policy, capturedOutcome) {
    if (typeof output !== "string")
        return output;
    if (policy?.backgroundSpawn) {
        const spawn = parseBackgroundSpawnOutcome(output, policy);
        if (spawn)
            return formatShellOutcomeDisplay(spawn.output, spawn.outcome);
        const failed = parseSoftBackgroundOutcome(output, policy);
        if (failed)
            return formatShellOutcomeDisplay(failed.output, failed.outcome);
    }
    if (!policy?.nativeOpenCode2
        && (policy?.timeoutBehavior === CURSOR_TIMEOUT_BACKGROUND || policy?.timeoutBehavior === CURSOR_TIMEOUT_CANCEL)) {
        const wrapper = parseSoftBackgroundOutcome(output, policy);
        if (wrapper)
            return formatShellOutcomeDisplay(wrapper.output, wrapper.outcome);
    }
    if ((capturedOutcome?.kind === "timeout" || capturedOutcome?.kind === "backgrounded")
        && hasHostBackgroundNotice(output)) {
        return formatShellOutcomeDisplay(output, capturedOutcome);
    }
    // Secondary display strings share the native outcome already captured from
    // the primary output. A successful command may print this exact envelope.
    const timeout = !capturedOutcome || capturedOutcome.kind === "timeout"
        ? parseOpenCodeTimeout(output) : undefined;
    if (timeout) {
        return formatShellOutcomeDisplay(timeout.output, {
            kind: "timeout",
            timeoutMs: timeout.timeoutMs,
        });
    }
    return output;
}
/** Sanitize a secondary display string (e.g. Bash `metadata.output`) for a registered call. */
export function sanitizeRegisteredCursorShellOutput(toolCallId, output) {
    if (typeof output !== "string")
        return output;
    if (typeof toolCallId !== "string" || !toolCallId)
        return output;
    return sanitizeCursorShellDisplayOutput(output, policies.get(toolCallId), outcomes.get(toolCallId));
}
function nativeDeadlineExpired(toolCallId) {
    const wrap = activeEnvWraps.get(toolCallId);
    return !!wrap && existsSync(join(pathDirectory(wrap.wrapperPath), TIMED_OUT_FILE));
}
function watchClassicHandoff(policy, outcome) {
    if (outcome.kind !== "backgrounded" || !policy?.sessionKey || !policy.managedTerminalFile
        || outcome.outputFile !== policy.managedTerminalFile)
        return;
    watchManagedShell({
        sessionKey: policy.sessionKey,
        shellId: outcome.shellId,
        recordPath: policy.managedTerminalFile,
        ...(policy.classicWatchCacheDir ? { classicCacheDir: policy.classicWatchCacheDir } : {}),
        command: policy.command,
    });
}
/**
 * Capture Bash completion in the classic plugin's after hook. Returns the
 * sanitized output that OpenCode should store and render.
 *
 * Guards non-string output (OpenCode 2.0 structured `Tool.Result.output`)
 * by returning it unchanged.
 */
export function captureCursorShellResult(toolCallId, output, metadata) {
    if (typeof output !== "string")
        return output;
    if (typeof toolCallId !== "string" || !toolCallId.startsWith("cursor_"))
        return output;
    const policy = policies.get(toolCallId);
    // Classic OpenCode returns exit:null only for its timeout/abort race. That
    // native outcome wins over any sentinel printed before the host killed it.
    // https://github.com/anomalyco/opencode/blob/v1.18.31/packages/opencode/src/tool/shell.ts#L542-L589
    if (metadata?.exit === null) {
        const timeout = parseOpenCodeTimeout(output);
        const outcome = timeout ? { kind: "timeout", timeoutMs: timeout.timeoutMs } : { kind: "aborted" };
        remember(outcomes, toolCallId, outcome);
        return timeout ? formatShellOutcomeDisplay(timeout.output, outcome) : output;
    }
    if (policy?.backgroundSpawn) {
        if (!policy.nativeOpenCode2) {
            const spawn = parseBackgroundSpawnOutcome(output, policy);
            if (spawn) {
                remember(outcomes, toolCallId, spawn.outcome);
                watchClassicHandoff(policy, spawn.outcome);
                return formatShellOutcomeDisplay(spawn.output, spawn.outcome);
            }
            const finished = parseSoftBackgroundOutcome(output, policy);
            if (finished) {
                remember(outcomes, toolCallId, finished.outcome);
                return formatShellOutcomeDisplay(finished.output, finished.outcome);
            }
        }
        // Native OpenCode 2.x `background: true` uses the host background notice.
    }
    // Private wrapper sentinels are meaningful only for calls we transformed.
    // A normal foreground command is allowed to print the same text verbatim.
    // Native 2.x wrappers print none: the host's exit code and notices say it.
    const wrapper = !policy?.nativeOpenCode2
        && (policy?.timeoutBehavior === CURSOR_TIMEOUT_BACKGROUND || policy?.timeoutBehavior === CURSOR_TIMEOUT_CANCEL)
        ? parseSoftBackgroundOutcome(output, policy)
        : undefined;
    if (wrapper) {
        remember(outcomes, toolCallId, wrapper.outcome);
        watchClassicHandoff(policy, wrapper.outcome);
        return formatShellOutcomeDisplay(wrapper.output, wrapper.outcome);
    }
    // OpenCode 2.x may background at its timeout (or via the user) instead of
    // killing. Reclassify before treating a numeric exit as success.
    const hostBackground = parseHostBackgroundOutcome(output, policy, metadata);
    if (hostBackground) {
        remember(outcomes, toolCallId, hostBackground.outcome);
        if (hostBackground.outcome.kind === "backgrounded" && (policy?.nativeOpenCode2 || policy?.mcpShell)) {
            const hostShellId = typeof metadata?.shellID === "string" ? metadata.shellID : undefined;
            if (hostShellId && policy.sessionKey) {
                const outcome = hostBackground.outcome;
                const view = registerNativeBackgroundedShell({
                    hostShellId,
                    sessionKey: policy.sessionKey,
                    outputFile: outcome.outputFile ?? "",
                    command: outcome.command,
                    workingDirectory: outcome.workingDirectory,
                    pid: outcome.pid,
                    elapsedSeconds: finiteNonNegative(metadata?.wallTimeSeconds),
                    terminalsRoot: policy.terminalsFolder,
                });
                if (view)
                    outcome.shellId = view.shellId;
                trackNativeShellNotice({
                    sessionKey: policy.sessionKey,
                    shellId: outcome.shellId,
                    command: outcome.command,
                    hostShellId,
                    ...(view ? { view } : {}),
                });
            }
        }
        // Host text already names the background shell; only append a timeout notice.
        return hostBackground.outcome.kind === "timeout"
            ? formatShellOutcomeDisplay(hostBackground.output, hostBackground.outcome)
            : hostBackground.output;
    }
    // The wrapper already printed the notice into this output.
    if (policy?.nativeOpenCode2 && nativeDeadlineExpired(toolCallId)) {
        const timeoutMs = policy.timeoutBehavior === CURSOR_TIMEOUT_CANCEL ? policy.timeoutMs : policy.hardTimeoutMs;
        remember(outcomes, toolCallId, { kind: "timeout", timeoutMs });
        return output;
    }
    // When the host supplied an exit code, successful stdout is not metadata.
    const timeout = metadata?.exit === undefined ? parseOpenCodeTimeout(output) : undefined;
    if (timeout) {
        const outcome = { kind: "timeout", timeoutMs: timeout.timeoutMs };
        remember(outcomes, toolCallId, outcome);
        return formatShellOutcomeDisplay(timeout.output, outcome);
    }
    const exitCode = finiteNonNegative(metadata?.exit);
    if (exitCode !== undefined) {
        remember(outcomes, toolCallId, {
            kind: "exit", code: exitCode, ...(policy?.nativeOpenCode2 && output === "" ? { empty: true } : {}),
        });
    }
    return output;
}
/** Record the host's authoritative error status, even if its SDK drops that flag. */
export function captureCursorShellFailure(toolCallId, error) {
    if (!policies.has(toolCallId))
        return;
    const message = (error instanceof Error ? error.message : String(error ?? "")) || "Shell execution failed";
    remember(failures, toolCallId, message);
}
/**
 * OpenCode 2 appends `Exit code: N` as the result's last text block, and shows
 * a placeholder for a command that printed nothing
 * (packages/core/src/shell/result.ts `notice` and `noOutput`, v2.5.1). Cursor
 * gets the code structurally and its stdout is only what the command printed,
 * so the live result drops both, or the suffix the classic projection adds,
 * when they match the captured exit. Stored history keeps them: a rebuilt
 * transcript has no other record of the code.
 */
export function withoutHostShellExitNotice(toolCallId, output) {
    const outcome = outcomes.get(toolCallId);
    if (outcome?.kind === "exit" && outcome.empty)
        return { type: "text", value: "" };
    const code = outcome?.kind === "exit" ? outcome.code : outcome?.kind === "timeout" ? TIMEOUT_EXIT_CODE : undefined;
    if (!code || !output || typeof output !== "object")
        return output;
    const { type, value } = output;
    const notice = hostShellExitNotice(code);
    if (type === "text" && typeof value === "string") {
        if (value === notice)
            return { ...output, value: "" };
        if (value.endsWith(`\n\n${notice}`))
            return { ...output, value: value.slice(0, -notice.length - 2) };
        return output;
    }
    if (type !== "content" || !Array.isArray(value) || value.length === 0)
        return output;
    const last = value.at(-1);
    if (last?.type !== "text" || last.text !== notice)
        return output;
    return { ...output, value: value.slice(0, -1) };
}
export function hostShellExitNotice(code) {
    return `Exit code: ${code}`;
}
/** OpenCode 1 keeps the exit only in metadata; give its request projection OpenCode 2's notice. */
export function withHostShellExitNotice(output, code) {
    return `${output}\n\n${hostShellExitNotice(code)}`;
}
/** Consume the structured result, with an inline fallback when no plugin hook ran. */
export function consumeCursorShellResult(toolCallId, output) {
    if (typeof toolCallId !== "string" || !toolCallId) {
        return { output };
    }
    let clean = output;
    const saved = outcomes.get(toolCallId);
    if (!saved)
        clean = captureCursorShellResult(toolCallId, output);
    // A replayed timeout carries OpenCode's block; the saved outcome already says it.
    const restored = saved?.kind === "timeout" ? parseOpenCodeTimeout(output) : undefined;
    if (saved && restored)
        clean = formatShellOutcomeDisplay(restored.output, saved);
    const outcome = outcomes.get(toolCallId);
    const error = failures.get(toolCallId);
    failures.delete(toolCallId);
    outcomes.delete(toolCallId);
    releaseCursorShellEnv(toolCallId);
    policies.delete(toolCallId);
    return { output: clean, outcome, ...(error ? { error } : {}) };
}
/** Test/process cleanup. */
export function resetCursorShellCalls() {
    const waiters = [...createGate.values()].flatMap((lane) => lane.waiters);
    createGate.clear();
    armedCalls.clear();
    for (const waiter of waiters)
        waiter.reject(new Error("cursor shell create gate reset"));
    for (const wrap of activeEnvWraps.values())
        cleanupShellEnvWrap(wrap);
    for (const policy of policies.values())
        releaseUnstartedTerminal(policy.managedJobDirectory);
    activeEnvWraps.clear();
    pendingEnvWraps.clear();
    policies.clear();
    outcomes.clear();
    failures.clear();
    shellConfiguration.defaultShell = undefined;
    configuredShells.clear();
}
