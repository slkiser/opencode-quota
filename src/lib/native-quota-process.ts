import { spawn } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import type { QuotaErrorCode } from "../core/types.js";

const OUTPUT_LIMIT = 1024 * 1024;
const STDERR_LIMIT = 8 * 1024;
const SHUTDOWN_GRACE_MS = 250;

export class NativeQuotaError extends Error {
  constructor(
    message: string,
    readonly code: QuotaErrorCode,
  ) {
    super(message);
  }
}

export function findNativeBinary(
  name: string,
  override: string | undefined,
  fallbackDirectories: readonly string[] = [],
): string | undefined {
  const executable = process.platform === "win32" ? `${name}.exe` : name;
  const candidates = override
    ? [override]
    : [...(process.env.PATH ?? "").split(delimiter), ...fallbackDirectories]
        .filter(isAbsolute)
        .map((directory) => join(directory, executable));
  return candidates.find((candidate) => {
    if (!isAbsolute(candidate)) return false;
    try {
      accessSync(candidate, constants.X_OK);
      // Follow symlinks for the check, then spawn the original alias (e.g. /snap/bin/agy).
      return statSync(candidate).isFile();
    } catch {
      return false;
    }
  });
}

type ProcessOptions<T> = {
  binary: string;
  args: string[];
  tool: string;
  timeoutMs?: number;
  start?: (write: (message: string) => void) => (chunk: string) => T | undefined;
  readExit?: (code: number | null, stdout: string, stderr: string) => T;
};

/**
 * A bounded invocation with no shell. On POSIX the private process group lets a timeout
 * stop launchers and their children too (for example, the npm Codex launcher).
 */
export function runNativeQuota<T>(options: ProcessOptions<T>): Promise<T> {
  const { binary, args, tool, start, readExit, timeoutMs = 10_000 } = options;
  return new Promise<T>((resolve, reject) => {
    const processGroup = process.platform !== "win32";
    const child = spawn(binary, args, {
      cwd: homedir(),
      detached: processGroup,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    let result: { value: T } | { error: unknown } | undefined;
    let shutdown: ReturnType<typeof setTimeout> | undefined;
    let stdout = "";
    let stderr = "";
    let bytes = 0;

    function kill() {
      try {
        if (processGroup && child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        // The child may have already exited.
      }
    }

    function forceShutdown() {
      kill();
      // Descendants can inherit these handles. Stop waiting on their streams after a forced stop.
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
    }

    function finish(outcome: NonNullable<typeof result>) {
      if (result) return;
      result = outcome;
      clearTimeout(deadline);
      child.stdin.end();
      shutdown = setTimeout(forceShutdown, SHUTDOWN_GRACE_MS);
    }

    const deadline = setTimeout(() => {
      finish({ error: new NativeQuotaError(`${tool} quota request timed out`, "timeout") });
      forceShutdown();
    }, timeoutMs);

    const failedStart = () =>
      new NativeQuotaError(
        `${tool} could not start. Check the executable in the OpenCode backend.`,
        "local_tool",
      );
    child.on("error", () => finish({ error: failedStart() }));
    // A process that exits while a request is being written can still have a reply queued.
    child.stdin.on("error", () => {});
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      if (stderr.length < STDERR_LIMIT) stderr += chunk.slice(0, STDERR_LIMIT - stderr.length);
    });

    const consume = start?.((message) => child.stdin.write(message));
    if (!consume) child.stdin.end();

    child.stdout.on("data", (chunk: string) => {
      if (result) return;
      bytes += Buffer.byteLength(chunk);
      if (bytes > OUTPUT_LIMIT) {
        finish({
          error: new NativeQuotaError(`${tool} quota response is too large`, "bad_response"),
        });
        forceShutdown();
        return;
      }
      if (!consume) {
        stdout += chunk;
        return;
      }
      try {
        const value = consume(chunk);
        if (value !== undefined) finish({ value });
      } catch (error) {
        finish({ error });
      }
    });

    child.on("close", (code) => {
      clearTimeout(deadline);
      clearTimeout(shutdown);
      if (processGroup && !result) kill();
      if (result) {
        if ("error" in result) reject(result.error);
        else resolve(result.value);
        return;
      }
      try {
        if (!readExit) {
          throw new NativeQuotaError(
            `${tool} exited before returning quota. Check the CLI version and login.`,
            "local_tool",
          );
        }
        resolve(readExit(code, stdout, stderr));
      } catch (error) {
        reject(error);
      }
    });
  });
}

export function isNativeLoginError(message: string): boolean {
  return /unauthenticated|unauthorized|not (?:authenticated|logged in|signed in)|sign[ -]?in|log[ -]?in|requires? (?:chatgpt|auth)|authentication|auth(?:entication)? (?:failed|failure|error)|\b401\b/iu.test(
    message,
  );
}
