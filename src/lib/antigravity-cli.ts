import { homedir } from "node:os";
import { join } from "node:path";
import { asRecord, nonEmptyString } from "./json-guards.js";
import {
  findNativeBinary,
  isNativeLoginError,
  NativeQuotaError,
  runNativeQuota,
} from "./native-quota-process.js";

const AGY = "Antigravity CLI";

export function antigravityBinary(): string | undefined {
  const directories =
    process.platform === "win32"
      ? [
          ...(process.env.LOCALAPPDATA
            ? [join(process.env.LOCALAPPDATA, "Programs", "Antigravity", "bin")]
            : []),
          join(homedir(), ".local", "bin"),
        ]
      : [
          join(homedir(), ".local", "bin"),
          join(homedir(), "bin"),
          "/opt/homebrew/bin",
          "/usr/local/bin",
          "/opt/Antigravity/bin",
          "/usr/bin",
          ...(process.platform === "linux" ? ["/snap/bin"] : []),
        ];
  return findNativeBinary("agy", process.env.AGY_BIN?.trim(), directories);
}

function usageError(diagnostic: string): never {
  if (
    /unknown (?:command|subcommand|flag|shorthand flag)|unrecognized (?:command|subcommand|option)|unexpected argument/iu.test(
      diagnostic,
    )
  ) {
    throw new NativeQuotaError(
      "Antigravity CLI does not support usage --json. Update to agy 1.5.22 or later.",
      "local_tool",
    );
  }
  if (/api[ -]?key/iu.test(diagnostic) || isNativeLoginError(diagnostic)) {
    throw new NativeQuotaError(
      "Antigravity quota requires a Google account login. Run agy in the OpenCode backend.",
      "login_expired",
    );
  }
  throw new NativeQuotaError(
    "Antigravity CLI quota request failed. Run agy usage --json to diagnose it.",
    "provider_error",
  );
}

export async function readAntigravityUsage(timeoutMs?: number): Promise<unknown[]> {
  const binary = antigravityBinary();
  if (!binary) {
    throw new NativeQuotaError(
      "Antigravity CLI not found on the trusted path. Install agy in the OpenCode backend or set AGY_BIN.",
      "local_tool",
    );
  }
  return runNativeQuota({
    binary,
    args: ["usage", "--json"],
    tool: AGY,
    timeoutMs,
    readExit(code, stdout, stderr) {
      const diagnostic = `${stderr}\n${stdout}`;
      if (code !== 0) usageError(diagnostic);
      let reply: Record<string, unknown> | null;
      try {
        reply = asRecord(JSON.parse(stdout));
      } catch {
        if (isNativeLoginError(diagnostic)) usageError(diagnostic);
        throw new NativeQuotaError("Antigravity CLI returned invalid quota JSON", "bad_response");
      }
      if (reply && typeof reply.status === "string" && reply.status !== "SUCCESS") {
        usageError(
          `${stderr}\n${nonEmptyString(reply.response) ?? ""}\n${nonEmptyString(reply.error) ?? ""}`,
        );
      }
      const command = asRecord(reply?.command);
      const groups = asRecord(command?.data)?.groups;
      if (command?.name !== "usage" || !Array.isArray(groups)) {
        throw new NativeQuotaError(
          "Antigravity CLI returned an unexpected quota response",
          "bad_response",
        );
      }
      return groups;
    },
  });
}
