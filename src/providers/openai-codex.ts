import { publicDetail } from "../core/redact.js";
import type { QuotaWindow } from "../core/types.js";
import { isIsoTime } from "../core/validate.js";
import { WINDOWS } from "../core/windows.js";
import { isCanonicalAccountingDecimal } from "../lib/accounting-format.js";
import { readCodexRateLimits } from "../lib/codex-app-server.js";
import { sanitizeSingleLineDisplaySnippet } from "../lib/display-sanitize.js";
import { clampPercent } from "../lib/format-utils.js";
import { asRecord, finiteNumber, nonEmptyString } from "../lib/json-guards.js";
import { NativeQuotaError } from "../lib/native-quota-process.js";
import { FIVE_HOUR, keySlug, MONTHLY, type ProviderRow, WEEKLY } from "./contract.js";
import { nativeQuotaAccount } from "./native-quota.js";

const MAIN_BUCKET = "codex";
const WINDOW_TYPES: Readonly<Partial<Record<number, QuotaWindow>>> = {
  1: "rpm",
  60: "hour",
  300: "five_hour",
  1440: "day",
  10080: "week",
  43200: "month",
  43800: "month",
  525600: "year",
};

function resetIso(value: unknown): string | undefined {
  const seconds = finiteNumber(value);
  const date = new Date((seconds ?? 0) * 1000);
  if (!(date.getTime() > 0)) return undefined;
  const iso = date.toISOString();
  return isIsoTime(iso) ? iso : undefined;
}

function normalizeWindow(
  value: unknown,
  bucketId: string,
  bucketName: string | undefined,
  slot: "primary" | "secondary",
): ProviderRow | undefined {
  const data = asRecord(value);
  const used = finiteNumber(data?.usedPercent);
  if (used === undefined) return undefined;
  const rawDuration = finiteNumber(data?.windowDurationMins);
  const duration =
    rawDuration && Number.isSafeInteger(rawDuration) && rawDuration > 0 ? rawDuration : undefined;
  const window = duration === undefined ? undefined : WINDOW_TYPES[duration];
  const knownSlot = [FIVE_HOUR, WEEKLY, MONTHLY].find((item) => item.window === window);
  const bucketKey = /^[A-Za-z0-9_-]{1,100}$/u.test(bucketId)
    ? bucketId
    : keySlug(bucketId).slice(0, 100);
  const main = bucketId === MAIN_BUCKET;
  const label = window
    ? WINDOWS[window].label
    : duration
      ? `${duration} min`
      : slot === "primary"
        ? "Primary"
        : "Secondary";
  const resetsAt = resetIso(data?.resetsAt);
  return {
    key: main && knownSlot ? knownSlot.key : `codex.${bucketKey || "bucket"}.${slot}`,
    label: sanitizeSingleLineDisplaySnippet(
      main ? label : `${publicDetail(bucketName ?? bucketId, 60)} · ${label}`,
      80,
    ),
    type: "quota",
    method: "local_cli",
    authority: "provider_reported",
    prominence: "primary",
    percentRemaining: clampPercent(100 - used),
    ...(window ? { window } : {}),
    ...(duration ? { windowDurationMinutes: duration } : {}),
    ...(resetsAt ? { resetsAt } : {}),
  };
}

function creditRow(key: string, label: string, balance: string | undefined): ProviderRow {
  return {
    key,
    label,
    type: "balance",
    method: "local_cli",
    authority: "provider_reported",
    prominence: "primary",
    ...(balance === undefined
      ? { text: "Unlimited credits" }
      : { amount: { decimal: balance, unit: { kind: "count", unit: "credit" } } }),
  };
}

function spendRow(value: unknown, key: string, label: string): ProviderRow | undefined {
  const spend = asRecord(value);
  const percent = finiteNumber(spend?.remainingPercent);
  if (percent === undefined && spend?.limit !== "unlimited") return undefined;
  const resetsAt = resetIso(spend?.resetsAt);
  return {
    key,
    label,
    type: "budget",
    method: "local_cli",
    authority: "provider_reported",
    prominence: "primary",
    ...(spend?.limit === "unlimited"
      ? { text: "Unlimited" }
      : { percentRemaining: clampPercent(percent ?? 0) }),
    ...(resetsAt ? { resetsAt } : {}),
  };
}

function codexRows(result: Record<string, unknown>): ProviderRow[] {
  const snapshots = asRecord(result.rateLimitsByLimitId);
  const primary = asRecord(result.rateLimits);
  // The standalone snapshot duplicates the default bucket on newer versions.
  const defaultId = nonEmptyString(primary?.limitId) ?? MAIN_BUCKET;
  const buckets = new Map<string, unknown>();
  if (primary) buckets.set(defaultId, primary);
  for (const [id, snapshot] of Object.entries(snapshots ?? {})) {
    if (asRecord(snapshot)) buckets.set(id, snapshot);
  }

  const rows: ProviderRow[] = [];
  const keys = new Set<string>();
  for (const [id, raw] of buckets) {
    const bucket = asRecord(raw);
    const name = nonEmptyString(bucket?.limitName);
    for (const slot of ["primary", "secondary"] as const) {
      const row = normalizeWindow(bucket?.[slot], id, name, slot);
      if (!row) continue;
      if (keys.has(row.key) && id === MAIN_BUCKET) row.key = `codex.${MAIN_BUCKET}.${slot}`;
      rows.push(row);
      keys.add(row.key);
    }

    // Spend control and workspace credits belong to the account, not each metered bucket.
    if (id !== defaultId) continue;
    const spend = spendRow(bucket?.individualLimit, "codex_spend_limit", "Spend limit");
    if (spend) rows.push(spend);
    const credits = asRecord(bucket?.credits);
    const balance = nonEmptyString(credits?.balance);
    if (credits?.unlimited === true)
      rows.push(creditRow("codex_credits", "Codex credits", undefined));
    else if (
      credits?.hasCredits === true &&
      balance &&
      isCanonicalAccountingDecimal(balance) &&
      !balance.startsWith("-")
    ) {
      rows.push(creditRow("codex_credits", "Codex credits", balance));
    }
  }
  const resetCount = finiteNumber(asRecord(result.rateLimitResetCredits)?.availableCount);
  if (resetCount !== undefined && Number.isSafeInteger(resetCount) && resetCount >= 0) {
    rows.push(creditRow("codex_reset_credits", "Codex reset credits", String(resetCount)));
  }
  if (!rows.length) {
    throw new NativeQuotaError(
      "Codex app-server returned no usable quota data",
      buckets.size ? "no_data" : "bad_response",
    );
  }
  return rows;
}

export function fetchCodexQuota(timeoutMs?: number) {
  return nativeQuotaAccount("Codex CLI", async () =>
    codexRows(await readCodexRateLimits(timeoutMs)),
  );
}
