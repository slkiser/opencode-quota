/** Local publishers replace one small JSON file at a time. No credentials or provider checks. */
import { constants, type FSWatcher, watch } from "node:fs";
import { lstat, mkdir, open, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { snapshotFilePath } from "../core/persist.js";
import type { ProviderSnapshot, QuotaRow, SessionModel } from "../core/types.js";
import { cleanText, isIsoTime, LABEL_MAX_CODE_POINTS, validateRows } from "../core/validate.js";
import { EXTERNAL_SLUG, isExternalProviderId } from "../settings/shared.js";
import { isRecord } from "./json-guards.js";

const ROW_ID = /^[a-z0-9_]{1,48}$/u;
const HOUR = 3600_000;
const MAX_BYTES = 128 * 1024;
const MAX_ROWS = 256;
const MAX_FILES = 64;

function directories(): string[] {
  const primary = join(dirname(snapshotFilePath()), "sources");
  // OpenCode 2 itself uses XDG on every platform. Also accept the native Windows state
  // folder for publishers without XDG, with the snapshot folder winning a name collision.
  const local = process.env.LOCALAPPDATA;
  return process.platform === "win32" && local && !process.env.XDG_STATE_HOME?.trim()
    ? [primary, join(local, "opencode", "opencode-quota", "sources")]
    : [primary];
}

async function files(): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (const dir of directories()) {
    try {
      if (!(await lstat(dir)).isDirectory()) continue;
      const entries = await readdir(dir, { withFileTypes: true });
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
        const id = "ext-" + entry.name.slice(0, -5);
        if (isExternalProviderId(id) && !found.has(id)) found.set(id, join(dir, entry.name));
        if (found.size === MAX_FILES) return found;
      }
    } catch {
      // Missing or inaccessible directory. A later refresh tries again.
    }
  }
  return found;
}

export async function externalProviderId(name: string): Promise<string | undefined> {
  const ids = await files();
  if (ids.has(name)) return name;
  const id = "ext-" + name;
  return ids.has(id) ? id : undefined;
}

type ExternalRow = QuotaRow & {
  observedAtMs: number;
  expiresAtMs: number;
};

export type ExternalProvider = Omit<ProviderSnapshot, "rows"> & { rows: ExternalRow[] };
export type ExternalRead = { sequence: number; providers: ExternalProvider[] };

function time(value: unknown): number {
  if (!isIsoTime(value)) throw new Error("invalid timestamp");
  // Date.parse alone accepts February 30.
  const date = value.slice(0, 10);
  if (new Date(date).toISOString().slice(0, 10) !== date) throw new Error("invalid date");
  return Date.parse(value);
}

function label(value: unknown): string {
  const text = cleanText(value, LABEL_MAX_CODE_POINTS);
  if (!text) throw new Error("invalid label");
  return text;
}

function isSourceObject(value: unknown): value is Record<string, unknown> {
  return (
    isRecord(value) &&
    !Object.hasOwn(value, "__proto__") &&
    !Object.hasOwn(value, "constructor") &&
    !Object.hasOwn(value, "prototype")
  );
}

function parseFile(providerId: string, data: unknown): ExternalProvider {
  if (
    !isSourceObject(data) ||
    data.version !== 1 ||
    !Array.isArray(data.accounts) ||
    data.accounts.length > 32
  )
    throw new Error("invalid source");
  const updated = time(data.updatedAt);
  const defaultExpiry = data.expiresAt === undefined ? undefined : time(data.expiresAt);
  const accounts = new Set<string>();
  const ids = new Set<string>();
  const rows: ExternalRow[] = [];
  for (const account of data.accounts) {
    if (
      !isSourceObject(account) ||
      typeof account.id !== "string" ||
      !EXTERNAL_SLUG.test(account.id) ||
      accounts.has(account.id) ||
      !Array.isArray(account.rows) ||
      rows.length + account.rows.length > MAX_ROWS
    )
      throw new Error("invalid account");
    accounts.add(account.id);
    const name = account.label === undefined ? undefined : label(account.label);
    const runtime = account.opencodeProviderId;
    if (runtime !== undefined && (typeof runtime !== "string" || !/^[\w.-]{1,128}$/u.test(runtime)))
      throw new Error("invalid provider");
    for (const item of account.rows) {
      if (
        !isSourceObject(item) ||
        typeof item.id !== "string" ||
        !ROW_ID.test(item.id) ||
        (item.value === undefined) === (item.percentRemaining === undefined)
      )
        throw new Error("invalid row");
      const id = `${providerId}.account.${account.id}.${item.id}`;
      if (ids.has(id)) throw new Error("duplicate row");
      ids.add(id);
      const observedAtMs = item.observedAt === undefined ? updated : time(item.observedAt);
      const expires = item.expiresAt === undefined ? defaultExpiry : time(item.expiresAt);
      const resets = item.resetsAt === undefined ? undefined : time(item.resetsAt);
      const expiresAtMs = Math.min(
        observedAtMs + (expires === undefined && resets === undefined ? HOUR : 8 * 24 * HOUR),
        expires ?? Infinity,
        resets ?? Infinity,
      );
      const [row] = validateRows(providerId, [
        {
          id,
          providerId,
          account: name,
          label: item.label,
          type: item.type === undefined ? "quota" : item.type,
          method: "local_estimation",
          authority: "locally_derived",
          prominence: "primary",
          text: item.value,
          percentRemaining: item.percentRemaining,
          window: item.window,
          resetsAt: item.resetsAt,
        },
      ]).rows;
      if (!row || (row.percentRemaining !== undefined && row.percentRemaining > 100))
        throw new Error("invalid row");
      rows.push({
        ...row,
        observedAtMs,
        expiresAtMs,
        ...(runtime ? { opencodeProviderId: runtime } : {}),
      });
    }
  }
  return {
    providerId,
    label: label(data.label),
    refreshing: false,
    rows,
    checkedAtMs: updated,
    okAtMs: updated,
  };
}

async function readFileBounded(path: string): Promise<unknown> {
  // Recheck after enumeration and after open, including on Windows without O_NOFOLLOW.
  const before = await lstat(path);
  if (!before.isFile() || before.size > MAX_BYTES) throw new Error("invalid file");
  const file = await open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    const stat = await file.stat();
    if (
      !stat.isFile() ||
      stat.size > MAX_BYTES ||
      before.dev !== stat.dev ||
      before.ino !== stat.ino
    )
      throw new Error("file changed");
    const buffer = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length !== stat.size) throw new Error("file changed");
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, length)));
  } finally {
    await file.close();
  }
}

/** Checks can span a deadline. Count newly expired rows alongside those dropped on read. */
export function externalProviderAt(provider: ExternalProvider, nowMs: number): ExternalProvider {
  if (!provider.rows.length) return provider;
  const rows = provider.rows.filter((row) => row.expiresAtMs > nowMs);
  const expired = provider.rows.length - rows.length;
  const observed = rows.length
    ? Math.min(...rows.map((row) => row.observedAtMs))
    : provider.checkedAtMs;
  if (!expired && observed === provider.okAtMs) return provider;
  const previous = Number(provider.debug?.find((item) => item.key === "expired_rows")?.value ?? 0);
  return {
    ...provider,
    rows,
    checkedAtMs: observed,
    okAtMs: observed,
    ...(expired ? { debug: [{ key: "expired_rows", value: String(previous + expired) }] } : {}),
  };
}

// A slower read in another session must never roll back a deletion.
let sequence = 0;
export async function readExternalSources(
  off: readonly string[],
  only?: string,
): Promise<ExternalRead> {
  const read: ExternalRead = { sequence: ++sequence, providers: [] };
  if (off.includes("external") || (only && !isExternalProviderId(only))) return read;
  for (const [providerId, path] of await files()) {
    if (off.includes(providerId) || (only && only !== providerId)) continue;
    try {
      const provider = parseFile(providerId, await readFileBounded(path));
      read.providers.push(externalProviderAt(provider, Date.now()));
    } catch {
      // Status only. Never expose a JSON parser message, path, label or offending value.
      read.providers.push({
        providerId,
        label: providerId,
        refreshing: false,
        rows: [],
        error: { code: "bad_response" },
        checkedAtMs: Date.now(),
        debug: [{ key: "source", value: "invalid or unreadable file" }],
      });
    }
  }
  return read;
}

export function externalPrefixes(
  providers: readonly ExternalProvider[],
  model: SessionModel,
): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  if (!model.providerID) return result;
  for (const provider of providers) {
    const prefixes = new Set(
      provider.rows
        .filter((row) => row.opencodeProviderId === model.providerID)
        .map((row) => row.id.slice(0, row.id.lastIndexOf(".") + 1)),
    );
    if (prefixes.size) result[provider.providerId] = [...prefixes];
  }
  return result;
}

/** Watch directories, not file inodes: publishers commonly replace files by rename. */
export function watchExternalSources(
  off: () => readonly string[],
  update: (read: ExternalRead) => void,
) {
  const watchers = new Map<string, FSWatcher>();
  let closed = false;
  let debounce: NodeJS.Timeout | undefined;
  let next: NodeJS.Timeout | undefined;
  function changed() {
    if (closed) return;
    clearTimeout(debounce);
    debounce = setTimeout(scan, 100);
    debounce.unref();
  }
  async function scan() {
    if (closed) return;
    const disabled = off();
    if (!disabled.includes("external")) {
      for (const dir of directories()) {
        if (watchers.has(dir)) continue;
        try {
          await mkdir(dir, { recursive: true, mode: 0o700 });
          if (!(await lstat(dir)).isDirectory() || closed || watchers.has(dir)) continue;
          const watcher = watch(dir, { persistent: false }, changed);
          watchers.set(dir, watcher);
          watcher.on("error", () => watcher.close());
          watcher.on("close", () => watchers.delete(dir));
        } catch {
          // Polling and normal snapshot reads still work on filesystems without watches.
        }
      }
    }
    if (closed) return;
    const read = await readExternalSources(off());
    if (closed) return;
    update(read);
    let delay = 15_000;
    for (const provider of read.providers)
      for (const row of provider.rows) delay = Math.min(delay, row.expiresAtMs - Date.now());
    clearTimeout(next);
    next = setTimeout(scan, Math.max(1, delay));
    next.unref();
  }
  void scan();
  return () => {
    closed = true;
    clearTimeout(debounce);
    clearTimeout(next);
    for (const watcher of watchers.values()) watcher.close();
  };
}
