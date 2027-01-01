/** Process and PATH safeguards shared by the built-in quota CLI adapters. */
import { type ChildProcess, spawn } from "node:child_process";
import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import type path from "node:path";
import { providerSignal } from "./provider-runner.js";

export const SHELL_LAUNCHER_NAMES = new Set([
  "bash",
  "bash.exe",
  "cmd",
  "cmd.exe",
  "command.com",
  "cscript.exe",
  "csh",
  "dash",
  "fish",
  "ksh",
  "powershell",
  "powershell.exe",
  "pwsh",
  "pwsh.exe",
  "sh",
  "sh.exe",
  "tcsh",
  "wscript.exe",
  "zsh",
]);
const SHELL_LAUNCHER_EXTENSIONS = new Set([
  ".bash",
  ".bat",
  ".cmd",
  ".com",
  ".fish",
  ".ps1",
  ".sh",
  ".zsh",
]);

/** `path.win32.relative` compares without case, matching NTFS, so `C:\Project` and `c:\project`
 * refuse an executor alike. */
export function isPathInside(paths: path.PlatformPath, parent: string, candidate: string): boolean {
  const relative = paths.relative(parent, candidate);
  return (
    relative === "" ||
    (relative !== ".." && !relative.startsWith(`..${paths.sep}`) && !paths.isAbsolute(relative))
  );
}

function stripPathQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/** The folders whose PATH entries and executables are not trusted: the project folder quota is
 * computed for, as given and with its links resolved, since a junction or symlink can name it under
 * another path. The home folder is not a project, so it gives none. */
export async function untrustedProjectFolders(
  paths: path.PlatformPath,
  cwd: string,
  home: string | undefined,
): Promise<string[]> {
  const resolved = paths.resolve(cwd);
  if (resolved === paths.resolve(home ?? homedir())) return [];
  const real = await realpath(resolved).catch(() => resolved);
  return real === resolved ? [resolved] : [resolved, real];
}

export function isInsideProject(
  paths: path.PlatformPath,
  projectFolders: readonly string[],
  candidate: string,
): boolean {
  return projectFolders.some((folder) => isPathInside(paths, folder, candidate));
}

export function listTrustedPathDirectories(
  paths: path.PlatformPath,
  pathEnv: string | undefined,
  projectFolders: readonly string[],
): string[] {
  const trusted = new Set<string>();
  for (const rawEntry of (pathEnv ?? "").split(paths.delimiter)) {
    const entry = stripPathQuotes(rawEntry);
    if (!paths.isAbsolute(entry)) continue;
    const resolved = paths.resolve(entry);
    if (isInsideProject(paths, projectFolders, resolved)) continue;
    trusted.add(resolved);
  }
  return [...trusted];
}

export function isShellLauncherPath(paths: path.PlatformPath, file: string): boolean {
  return (
    SHELL_LAUNCHER_EXTENSIONS.has(paths.extname(file).toLowerCase()) ||
    SHELL_LAUNCHER_NAMES.has(paths.basename(file).toLowerCase())
  );
}

/** Returns a copy of `env` with every case variant of `key` replaced by `key=value`, so Windows
 * never passes duplicate keys that differ only in casing. */
export function envWithCaseInsensitiveOverride(
  env: NodeJS.ProcessEnv,
  key: string,
  value: string,
): NodeJS.ProcessEnv {
  const lower = key.toLowerCase();
  const result: NodeJS.ProcessEnv = {};
  for (const [name, existing] of Object.entries(env)) {
    if (name.toLowerCase() === lower) continue;
    result[name] = existing;
  }
  result[key] = value;
  return result;
}

/** The child gets exactly one PATH: the filtered list. Windows reads environment names without case
 * and a parent can carry both `Path` and `PATH`, so every case variant is dropped first. */
export function envWithTrustedPath(
  env: NodeJS.ProcessEnv,
  trusted: readonly string[],
  paths: path.PlatformPath,
): NodeJS.ProcessEnv {
  return envWithCaseInsensitiveOverride(env, "PATH", trusted.join(paths.delimiter));
}

export type CliSpawnRequest = {
  file: string;
  args: readonly string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  stdoutLimitBytes: number;
  stderrLimitBytes: number;
  stdin: "ignore";
  shell: false;
  killGraceMs: number;
};

export type CliSpawnResult = {
  /** stdout held a whole document, so the exit code was never waited for. */
  complete?: true;
  code: number | null;
  stdout: Buffer;
  stderr: Buffer;
  timedOut: boolean;
  truncated: boolean;
  spawnErrorCode?: string;
};

function errorCode(error: unknown): string | undefined {
  return error && typeof error === "object" && "code" in error
    ? String((error as { code?: unknown }).code)
    : undefined;
}

function signalProcessGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (!child.pid) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      // already exited
    }
  }
}

/**
 * Run the CLI without a shell or a Windows console window, with stdin ignored and stdout/stderr
 * capped. A timeout or an overflow sends SIGTERM to the process group, then SIGKILL after
 * `killGraceMs`.
 */
export async function runQuotaCli(
  request: CliSpawnRequest,
  finishOn: "json" | "exit",
): Promise<CliSpawnResult> {
  const signal = providerSignal.getStore();
  signal?.throwIfAborted();
  return await new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawn(request.file, [...request.args], {
        cwd: request.cwd,
        env: request.env,
        argv0: request.file,
        shell: false,
        detached: true,
        // OpenCode is a GUI process and `bl` is a console program, so without this every check
        // opens a window. A launcher that spawns node itself (bun's global shim) still opens one,
        // so the shim route resolves to node when it can.
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      resolve({
        code: null,
        stdout: Buffer.alloc(0),
        stderr: Buffer.alloc(0),
        timedOut: false,
        truncated: false,
        spawnErrorCode: errorCode(error),
      });
      return;
    }

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let timedOut = false;
    let truncated = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;

    function stop(): void {
      if (killTimer !== undefined) return;
      signalProcessGroup(child, "SIGTERM");
      // `close` waits on the stdout pipe, which a killed child's grandchild may still hold, so a
      // timed-out check could never answer and the store's read timeout would key the rows under
      // `memory-`. Answer here once escalated: `timedOut` is set, so this reads as a timeout.
      killTimer = setTimeout(() => {
        finish(null);
      }, request.killGraceMs);
    }

    function collect(chunks: Buffer[], limit: number): (chunk: Buffer) => void {
      let size = 0;
      return (chunk) => {
        const room = limit - size;
        if (room > 0 && chunk.length <= room) {
          chunks.push(chunk);
          size += chunk.length;
          return;
        }
        if (room > 0) chunks.push(chunk.subarray(0, room));
        size = limit;
        if (!truncated) {
          truncated = true;
          stop();
        }
      };
    }

    function finish(code: number | null, spawnErrorCode?: string, complete = false): void {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal?.removeEventListener("abort", onTimeout);
      if (complete || timedOut || truncated) {
        // Drop the pipes and unref the dying child, so it cannot keep the parent's event loop alive.
        child.stdout?.destroy();
        child.stderr?.destroy();
        child.unref();
      }
      if (killTimer !== undefined) {
        clearTimeout(killTimer);
        signalProcessGroup(child, "SIGKILL");
      }
      resolve({
        code,
        stdout: Buffer.concat(stdoutChunks),
        stderr: Buffer.concat(stderrChunks),
        timedOut,
        truncated,
        ...(complete ? { complete: true } : {}),
        ...(spawnErrorCode ? { spawnErrorCode } : {}),
      });
    }

    function onTimeout(): void {
      timedOut = true;
      stop();
    }
    const timeout = setTimeout(onTimeout, request.timeoutMs);
    signal?.addEventListener("abort", onTimeout, { once: true });

    /** A whole document in the pipe ends the wait without an exit code: `bl` up to 2.8.0 keeps the
     * process alive after answering while it flushes usage telemetry. The document is already
     * complete, so nothing is lost; a failure document is left to the parser, an incomplete one
     * falls through to the timeout. */
    function wholeDocument(): boolean {
      if (settled || timedOut || truncated) return false;
      const text = Buffer.concat(stdoutChunks).toString("utf8");
      if (!text.trim()) return false;
      try {
        JSON.parse(text);
      } catch {
        return false;
      }
      return true;
    }

    const collectStdout = collect(stdoutChunks, request.stdoutLimitBytes);
    child.stdout?.on("data", (chunk) => {
      collectStdout(chunk);
      if (finishOn === "json" && wholeDocument()) {
        signalProcessGroup(child, "SIGKILL");
        finish(null, undefined, true);
      }
    });
    child.stderr?.on("data", collect(stderrChunks, request.stderrLimitBytes));
    child.on("error", (error) => finish(null, errorCode(error)));
    child.on("close", (code) => finish(code));
  });
}
