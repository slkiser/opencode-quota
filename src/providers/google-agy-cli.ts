import { publicDetail } from "../core/redact.js";
import { isIsoTime } from "../core/validate.js";
import { readAntigravityUsage } from "../lib/antigravity-cli.js";
import { sanitizeSingleLineDisplaySnippet } from "../lib/display-sanitize.js";
import { formatAgyFamilyLabel, normalizeAgyWindow } from "../lib/google-agy.js";
import { asRecord, finiteNumber, nonEmptyString } from "../lib/json-guards.js";
import { NativeQuotaError } from "../lib/native-quota-process.js";
import { FIVE_HOUR, keySlug, type ProviderRow, WEEKLY } from "./contract.js";
import { remainingCount } from "./google-oauth-provider.js";
import { nativeQuotaAccount } from "./native-quota.js";

function cliBucketRow(raw: unknown, family: string): ProviderRow | undefined {
  const bucket = asRecord(raw);
  if (!bucket || bucket.disabled === true) return undefined;
  const id = nonEmptyString(bucket.id);
  if (!id) return undefined;
  const fraction = finiteNumber(bucket.remaining_fraction);
  const amount = finiteNumber(bucket.remaining_amount);
  const remaining = remainingCount(
    amount === undefined ? nonEmptyString(bucket.remaining_amount) : String(amount),
    "unit",
  );
  const percentRemaining =
    fraction !== undefined && fraction >= 0 && fraction <= 1 ? fraction * 100 : undefined;
  if (percentRemaining === undefined && !remaining) return undefined;

  const sourceWindow = nonEmptyString(bucket.window);
  const window = normalizeAgyWindow(sourceWindow);
  const slot = window ? (window.window === "weekly" ? WEEKLY : FIVE_HOUR) : undefined;
  const familyKey = keySlug(family);
  const resetsAt = bucket.reset_time;
  return {
    key: `${familyKey.slice(0, 60) || "quota"}.${slot?.key ?? (keySlug(id).slice(0, 60) || "bucket")}`,
    label: sanitizeSingleLineDisplaySnippet(
      `${family} ${slot?.label ?? publicDetail(sourceWindow ?? nonEmptyString(bucket.name) ?? id, 40)}`,
      80,
    ),
    type: "quota",
    method: "local_cli",
    authority: "provider_reported",
    prominence: "primary",
    ...(slot ? { window: slot.window, windowDurationMinutes: slot === WEEKLY ? 10_080 : 300 } : {}),
    ...(percentRemaining !== undefined ? { percentRemaining } : {}),
    ...(remaining ? { remaining } : {}),
    // CLI uses the Unix epoch until an unused bucket begins its first window.
    ...(isIsoTime(resetsAt) && Date.parse(resetsAt) > 0 ? { resetsAt } : {}),
  };
}

function cliRows(groups: unknown[]): ProviderRow[] {
  const rows = new Map<string, ProviderRow>();
  const keys = new Set<string>();
  for (const raw of groups) {
    const group = asRecord(raw);
    const name = nonEmptyString(group?.name);
    if (!name || !Array.isArray(group?.buckets)) continue;
    for (const bucket of group.buckets) {
      const row = cliBucketRow(bucket, formatAgyFamilyLabel(publicDetail(name, 60)));
      if (!row) continue;
      // Shared quota has one row per group and window. Keep distinct bucket IDs if a
      // group happens to report more than one bucket of the same length.
      const id = keySlug(nonEmptyString(asRecord(bucket)?.id) ?? "").slice(0, 70);
      const baseKey = row.key;
      const duplicate = rows.get(`${baseKey}:${id}`);
      if (duplicate) {
        if ((duplicate.percentRemaining ?? Infinity) <= (row.percentRemaining ?? Infinity))
          continue;
        row.key = duplicate.key;
      } else if (keys.has(baseKey) && id) {
        row.key = `${baseKey}.${id}`;
      }
      rows.set(`${baseKey}:${id}`, row);
      keys.add(row.key);
    }
  }
  if (rows.size === 0) {
    throw new NativeQuotaError("Antigravity CLI returned no usable quota data", "no_data");
  }
  return [...rows.values()];
}

export function fetchAntigravityCliQuota(timeoutMs?: number) {
  return nativeQuotaAccount("Antigravity CLI", async () =>
    cliRows(await readAntigravityUsage(timeoutMs)),
  );
}
