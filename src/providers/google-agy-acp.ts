import { execFile } from "child_process";

import { sanitizeDisplayText } from "../lib/display-sanitize.js";
import type { QuotaProvider } from "../lib/entries.js";
import { isCanonicalProviderAvailable } from "../lib/provider-availability.js";
import { parseProviderModelRef } from "../lib/provider-model-matching.js";
import {
  failedAccount,
  FIVE_HOUR,
  keySlug,
  type ProviderFetchResult,
  type ProviderRow,
  WEEKLY,
  windowRows,
} from "./contract.js";

const PROVIDER_ID = "google-agy-acp";
const ACCOUNT = "agy";
const DEFAULT_TIMEOUT_MS = 15_000;
const USAGE_ARGS = ["-p", "/usage", "--output-format", "json"];

type UsageBucket = { window?: string; remaining_fraction?: number; reset_time?: string };
type UsageGroup = { name?: string; buckets?: UsageBucket[] };
type UsageOutput = {
  status?: string;
  response?: string;
  command?: { data?: { groups?: UsageGroup[] } };
};

type RunResult = { stdout: string; error?: string };

/** The agy binary: `OPENCODE_AGY_PATH` (as the opencode-agy-auth plugin reads it) or `agy` on PATH. */
function agyBinary(): string {
  return process.env.OPENCODE_AGY_PATH?.trim() || "agy";
}

function runAgy(file: string, timeout: number): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(
      file,
      USAGE_ARGS,
      { encoding: "utf8", timeout, maxBuffer: 1024 * 1024, windowsHide: true },
      (error, stdout) => {
        if (!error) return resolve({ stdout });
        const e = error as Error & { code?: number | string; killed?: boolean };
        if (e.code === "ENOENT") return resolve({ stdout, error: `agy CLI not found (${file})` });
        if (e.killed || e.code === "ETIMEDOUT") {
          return resolve({ stdout, error: `agy /usage timed out after ${timeout} ms` });
        }
        // agy prints a JSON status even when it exits non-zero; parse it when present.
        resolve({ stdout, error: stdout.trim() ? undefined : `agy /usage failed: ${e.message}` });
      },
    );
  });
}

function formatFamilyLabel(family: string): string {
  if (family === "Gemini Models") return "Gemini";
  if (family === "Claude and GPT models") return "Claude/GPT";
  return family;
}

/** An unused bucket reports a reset at the Unix epoch: it has no reset time. */
function resetTime(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms > 0
    ? new Date(ms).toISOString().replace(".000Z", "Z")
    : undefined;
}

function usageRows(groups: readonly UsageGroup[]): ProviderRow[] {
  const rows: ProviderRow[] = [];
  for (const group of groups) {
    const family = formatFamilyLabel(group.name ?? "");
    const familyKey = keySlug(family);
    if (!familyKey) continue;
    for (const bucket of group.buckets ?? []) {
      if (typeof bucket.remaining_fraction !== "number") continue;
      const slot =
        bucket.window === "weekly" ? WEEKLY : bucket.window === "5h" ? FIVE_HOUR : undefined;
      if (!slot) continue;
      rows.push(
        ...windowRows(
          [
            {
              slot: {
                key: `${familyKey}.${slot.key}`,
                label: `${family} ${slot.label}`,
                window: slot.window,
              },
              value: {
                percentRemaining: Math.max(0, Math.min(100, bucket.remaining_fraction * 100)),
                resetTimeIso: resetTime(bucket.reset_time),
              },
            },
          ],
          "local_cli",
        ),
      );
    }
  }
  return rows;
}

function failed(message: string): ProviderFetchResult {
  return {
    attempted: true,
    accounts: [failedAccount(ACCOUNT, sanitizeDisplayText(message))],
    debug: [],
  };
}

/** True for a model of the opencode-agy-auth `google-agy-acp` provider. */
function isAgyAcpModel(model: string): boolean {
  return parseProviderModelRef(model).providerId === PROVIDER_ID;
}

/** Quota for the opencode-agy-auth `google-agy-acp` provider, read from `agy -p /usage`. */
export const googleAgyAcpProvider: QuotaProvider = {
  id: PROVIDER_ID,
  // The agy login lives in agy (OS keyring); nothing here can name the account it reads.
  cachePolicy: { kind: "uncached" },
  isAvailable: (ctx) =>
    isCanonicalProviderAvailable({ ctx, providerId: PROVIDER_ID, fallbackOnError: false }),
  matchesCurrentModel: isAgyAcpModel,
  async fetch(ctx) {
    const timeout = ctx.config.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS;
    const run = await runAgy(agyBinary(), timeout);
    if (run.error) return failed(run.error);

    let output: UsageOutput;
    try {
      output = JSON.parse(run.stdout) as UsageOutput;
    } catch {
      return failed("agy /usage output is not JSON");
    }
    if (output.status !== "SUCCESS") {
      return failed(
        `agy /usage failed: ${output.response?.trim() || output.status || "unknown status"}`,
      );
    }
    const rows = usageRows(output.command?.data?.groups ?? []);
    if (rows.length === 0) return failed("agy /usage reported no quota buckets");
    return { attempted: true, accounts: [{ name: ACCOUNT, rows, errors: [] }], debug: [] };
  },
};
