/** The Codex CLI owns this sign-in. Only the CLI can renew it. */
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { isRecord } from "./json-guards.js";
import { chatgptAccountId, parseJwtPayload } from "./openai.js";

export type CodexCliAuth = {
  /** A fixed display label. The actual directory can contain private information. */
  location: "$CODEX_HOME/auth.json" | "~/.codex/auth.json";
} & (
  | { state: "missing" }
  | { state: "unavailable"; detail: string }
  | {
      state: "configured";
      sourceKey: "codex";
      accessToken: string;
      accountId?: string;
      expiresAt?: number;
    }
);

export function codexCliAuthPath(env: NodeJS.ProcessEnv): string {
  return join(env.CODEX_HOME?.trim() || join(homedir(), ".codex"), "auth.json");
}

export async function readCodexCliAuth(
  env: NodeJS.ProcessEnv = process.env,
): Promise<CodexCliAuth> {
  const location = env.CODEX_HOME?.trim() ? "$CODEX_HOME/auth.json" : "~/.codex/auth.json";
  const unavailable = (detail: string): CodexCliAuth => ({
    state: "unavailable",
    location,
    detail,
  });
  let content: string;
  try {
    content = await readFile(codexCliAuthPath(env), "utf8");
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return { state: "missing", location };
    return unavailable("Cannot read the Codex CLI sign-in.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return unavailable("The Codex CLI sign-in is not valid JSON.");
  }
  const tokens = isRecord(parsed) && isRecord(parsed.tokens) ? parsed.tokens : undefined;
  const accessToken = tokens?.access_token;
  if (typeof accessToken !== "string" || !/^[!-~]+$/u.test(accessToken)) {
    return unavailable("The Codex CLI sign-in has no access token.");
  }
  const claims = parseJwtPayload(accessToken);
  const accountId = chatgptAccountId(claims, tokens?.account_id);
  if (accountId === null)
    return unavailable("Cannot verify the Codex CLI account. Run `codex login`.");
  const exp = claims?.exp;
  if (
    exp !== undefined &&
    (typeof exp !== "number" || !Number.isFinite(new Date(exp * 1000).getTime()))
  ) {
    return unavailable("Invalid Codex CLI expiry. Run `codex login`.");
  }
  return {
    state: "configured",
    sourceKey: "codex",
    location,
    accessToken,
    ...(accountId ? { accountId } : {}),
    ...(exp !== undefined ? { expiresAt: exp * 1000 } : {}),
  };
}
