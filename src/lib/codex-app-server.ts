import { asRecord, isRecord, nonEmptyString } from "./json-guards.js";
import {
  findNativeBinary,
  isNativeLoginError,
  NativeQuotaError,
  runNativeQuota,
} from "./native-quota-process.js";

const CODEX = "Codex CLI";

export function codexBinary(): string | undefined {
  return findNativeBinary("codex", process.env.OPENCODE_QUOTA_CODEX_BIN?.trim());
}

function replyError(message: Record<string, unknown>, stage: string): never {
  const error = asRecord(message.error);
  if (error?.code === -32601) {
    throw new NativeQuotaError(
      "Codex CLI does not support the quota RPC. Update Codex.",
      "local_tool",
    );
  }
  if (error && isNativeLoginError(nonEmptyString(error.message) ?? "")) {
    throw new NativeQuotaError(
      "Codex requires a ChatGPT login. Run codex login in the OpenCode backend.",
      "login_expired",
    );
  }
  throw new NativeQuotaError(`Codex app-server ${stage} request failed`, "bad_response");
}

export async function readCodexRateLimits(timeoutMs?: number): Promise<Record<string, unknown>> {
  const binary = codexBinary();
  if (!binary) {
    throw new NativeQuotaError(
      "Codex CLI not found on the trusted path. Install it in the OpenCode backend or set OPENCODE_QUOTA_CODEX_BIN.",
      "local_tool",
    );
  }
  return runNativeQuota({
    binary,
    args: ["app-server", "--listen", "stdio://"],
    tool: CODEX,
    timeoutMs,
    start(write) {
      const send = (message: Record<string, unknown>) => write(`${JSON.stringify(message)}\n`);
      let initialized = false;
      let pending = "";
      send({
        id: 1,
        method: "initialize",
        params: { clientInfo: { name: "opencode-quota", version: "1" } },
      });
      return (chunk) => {
        pending += chunk;
        let newline = pending.indexOf("\n");
        while (newline !== -1) {
          const line = pending.slice(0, newline).trim();
          pending = pending.slice(newline + 1);
          newline = pending.indexOf("\n");
          if (!line) continue;
          let reply: unknown;
          try {
            reply = JSON.parse(line);
          } catch {
            throw new NativeQuotaError("Codex app-server returned invalid JSON", "bad_response");
          }
          if (!isRecord(reply)) continue;
          if (typeof reply.method === "string") {
            // External-token mode expects its original host to refresh credentials.
            if (reply.method === "account/chatgptAuthTokens/refresh" && reply.id !== undefined) {
              throw new NativeQuotaError(
                "Codex requires a managed ChatGPT login. Run codex login in the OpenCode backend.",
                "login_expired",
              );
            }
            continue;
          }
          if (!initialized && reply.id === 1) {
            if (!isRecord(reply.result)) replyError(reply, "initialize");
            initialized = true;
            send({ method: "initialized" });
            send({ id: 2, method: "account/rateLimits/read" });
          } else if (initialized && reply.id === 2) {
            if (!isRecord(reply.result)) replyError(reply, "quota");
            return reply.result;
          }
        }
      };
    },
  });
}
