/**
 * The usage report: what OpenCode's own message history used and would cost at configured
 * or API list prices, for one range, with every number the view shows: totals, cost by token type,
 * cache savings, the share of tokens without a price, and breakdowns by provider, model and
 * day. Plain JSON, because it travels over the RPC.
 *
 * Rules:
 * - Messages are OpenCode's assistant messages and the compactions that recorded usage, picked
 *   by creation time. A fork starts with copies of its parent's messages; only the parent
 *   counts them, in every range (`readUsageMessagePages` leaves them out).
 * - Requests count completed, non-aborted assistant messages with token usage metadata, plus
 *   compactions with recorded usage. Assistant messages without completion or usage metadata are
 *   not requests.
 * - Cost prefers explicit prices from the report location's OpenCode config, then the shared
 *   resolver (models.dev snapshot, Cursor's own table). A model without a usable rate adds
 *   tokens but no cost; its tokens are the unpriced share. A failed compaction names no model,
 *   so its tokens are unpriced too (provider and model "unknown").
 * - Sessions count conversations: a subagent session counts as part of its top parent.
 * - "session" reads the session and its subagent sessions, or the session alone with
 *   `subagents: false`. The sidebar's session line (`sessionUsage`) counts with these same rules.
 * - Ranges and days are local calendar days: "7d" is today and the 6 days before it, and
 *   "between" includes both dates. "24h" is the rolling last 24 hours. "all" has no window.
 * - Token kinds: cached input = cache reads; uncached input = input + cache writes;
 *   output = output + reasoning; processed = all three. By type, input, cache reads, cache
 *   writes and output (with reasoning) each count on their own.
 * - The history is read in pages, and the plugin's other work runs between pages. Identical
 *   questions share one read: see `usageReport`.
 */
import { stat } from "node:fs/promises";

import { parseCalendarDate } from "../lib/calendar-date.js";
import { sanitizeSingleLineDisplayText } from "../lib/display-sanitize.js";
import {
  activePriceList,
  type ConnectedUsagePrices,
  connectedUsagePrices,
} from "../lib/modelsdev-pricing.js";
import { getOpenCodeDbPath } from "../lib/opencode-db-path.js";
import {
  type OpenCodeSessionInfo,
  readAllSessionsIndex,
  readUsageMessagePages,
  resolveSessionTree,
} from "../lib/opencode-storage.js";
import {
  type ConfiguredUsagePrices,
  EMPTY_CONFIGURED_USAGE_PRICES,
  loadConfiguredUsagePrices,
} from "../lib/opencode-usage-pricing.js";
import { type MessagePrice, priceMessage } from "../lib/pricing-key.js";
import { type TokenBuckets, tokenBucketsFromMessage } from "../lib/token-buckets.js";
import type { SessionModelInput, SessionTokens, Words } from "./types.js";
import type { UsageRange } from "./usage-ranges.js";

export {
  DEFAULT_USAGE_RANGE,
  parseUsageArguments,
  USAGE_RANGES,
  type UsageRange,
  usageRangeLabel,
} from "./usage-ranges.js";

export type UsageQuery = {
  range: UsageRange;
  /** The session for "session", which also counts its subagent sessions. */
  sessionID?: string;
  /** For "session": false counts the session alone, without its subagent sessions. */
  subagents?: boolean;
  /** Local dates like "2026-01-31" for "between", both included. */
  from?: string;
  to?: string;
};

/** Token counts by kind; `processed` = `cachedInput` + `uncachedInput` + `output`. */
type UsageTokens = {
  processed: number;
  cachedInput: number;
  uncachedInput: number;
  output: number;
};

/** Cost or tokens by the kinds that have their own price. */
export type UsageByType = {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  /** Output and reasoning. */
  output: number;
};

/** One breakdown line. Shares are 0..1 of the report's total, and 0 when that total is 0. */
export type UsageRow = {
  costUsd: number;
  costShare: number;
  /** Processed tokens. */
  tokens: number;
  tokenShare: number;
  /** Processed tokens of models without a price; they add no cost. */
  unpricedTokens: number;
};

export type UsageProviderRow = UsageRow & {
  /** OpenCode's provider id, for example "anthropic" or "github-copilot". */
  providerID: string;
  sessions: number;
  /** This provider's requests, counted like `totals.requests`. */
  requests: number;
};

/** `date` is a local day like "2026-01-31". */
export type UsageDayRow = UsageRow & { date: string };

export type UsageModelRow = UsageRow & {
  providerID: string;
  modelID: string;
  /** True when any of its messages had a price (a price can depend on the prompt's size). */
  priced: boolean;
  costByType: UsageByType;
  tokensByType: UsageByType;
  /**
   * The model's days with usage, oldest first; days without usage are left out. A day is priced
   * when any of the model's messages that day had a price.
   */
  days: Array<{ date: string; costUsd: number; tokens: number; priced: boolean }>;
};

export type UsageReport = {
  range: UsageRange;
  /** The time window (epoch ms, both included); absent for "all" and "session". */
  sinceMs?: number;
  untilMs?: number;
  /** Present for "session". */
  sessionID?: string;
  generatedAtMs: number;
  totals: {
    costUsd: number;
    sessions: number;
    /** Completed assistant messages with usage metadata, plus usage-bearing compactions. */
    requests: number;
    tokens: UsageTokens;
    tokensByType: UsageByType;
    costByType: UsageByType;
    cacheSavingsUsd: number;
    unpricedTokens: number;
    /** `unpricedTokens` / `tokens.processed`. */
    unpricedShare: number;
  };
  /** Most cost first, then most tokens. */
  providers: UsageProviderRow[];
  /** Most cost first, then most tokens. */
  models: UsageModelRow[];
  /** Every local day of the range (or from the first to the last message), oldest first. */
  days: UsageDayRow[];
  /**
   * OpenCode's name for each provider of `providers` that OpenCode lists, by provider id, like
   * "Moonshot AI" for "moonshotai". The server plugin adds it (`withProviderNames`).
   */
  providerNames?: Record<string, string>;
};

/** How many local days the rolling ranges cover, today included. */
const RANGE_DAYS: Partial<Record<UsageRange, number>> = {
  today: 1,
  "7d": 7,
  "30d": 30,
  "90d": 90,
};

const HOUR_MS = 60 * 60 * 1000;

/** Rows read in one go: one page holds the event loop for a few milliseconds. */
const PAGE_ROWS = 250;

const REPORT_REUSE_MS = 30_000;

type TimeWindow = { sinceMs?: number; untilMs?: number };

type MessageUse = {
  priced: boolean;
  tokens: UsageTokens;
  tokensByType: UsageByType;
  costByType: UsageByType;
  costUsd: number;
  cacheSavingsUsd: number;
};

type Tally = { costUsd: number; tokens: number; unpricedTokens: number };

/**
 * The local midnight that starts a day; `day` may run past the month. Unlike
 * `new Date(year, month, day)`, it keeps years below 100 as they are.
 */
function localDayStart(year: number, monthIndex: number, day: number): number {
  const date = new Date(2000, 0, 1);
  date.setFullYear(year, monthIndex, day);
  return date.getTime();
}

function localMidnight(ms: number, dayOffset: number): number {
  const date = new Date(ms);
  return localDayStart(date.getFullYear(), date.getMonth(), date.getDate() + dayOffset);
}

function localDate(ms: number): string {
  const date = new Date(ms);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${String(date.getFullYear()).padStart(4, "0")}-${month}-${day}`;
}

/** The local midnight that starts `text` ("2026-01-31"). */
function parseLocalDate(text: string | undefined, field: "from" | "to"): number {
  // The RPC checks dates with this same rule, so a date it lets through never fails here.
  const date = parseCalendarDate(text);
  if (!date) throw new Error(`${field} must be a date like 2026-01-31`);
  return localDayStart(date.year, date.month - 1, date.day);
}

function resolveWindow(query: UsageQuery, nowMs: number): TimeWindow {
  if (query.range === "24h") return { sinceMs: nowMs - 24 * HOUR_MS, untilMs: nowMs };
  const rangeDays = RANGE_DAYS[query.range];
  if (rangeDays !== undefined) {
    return { sinceMs: localMidnight(nowMs, 1 - rangeDays), untilMs: nowMs };
  }
  if (query.range !== "between") return {};
  const fromMs = parseLocalDate(query.from, "from");
  const toMs = parseLocalDate(query.to, "to");
  if (toMs < fromMs) throw new Error(`to (${query.to}) is before from (${query.from})`);
  // The storage bounds are inclusive: end 1 ms before the next day starts.
  return { sinceMs: fromMs, untilMs: localMidnight(toMs, 1) - 1 };
}

function requireSessionID(query: UsageQuery): string {
  if (!query.sessionID) throw new Error(`sessionID is required for range ${query.range}`);
  return query.sessionID;
}

/**
 * The sessions "session" reads: the session and its subagent sessions, or the session alone
 * with `subagents: false`. Undefined for the other ranges, which read them all.
 */
async function sessionsToRead(
  query: UsageQuery,
  sessionsIndex: Record<string, OpenCodeSessionInfo>,
  dbPath: string,
): Promise<string[] | undefined> {
  if (query.range !== "session") return undefined;
  const sessionID = requireSessionID(query);
  // Resolving the tree checks the session's id and that it exists, for either answer.
  const tree = await resolveSessionTree(sessionID, dbPath, sessionsIndex);
  return query.subagents === false ? [sessionID] : tree;
}

/** The session at the top of `sessionID`'s parent chain (subagents belong to their parent). */
function topSessionID(sessionID: string, index: Record<string, OpenCodeSessionInfo>): string {
  const seen = new Set<string>([sessionID]);
  let current = sessionID;
  for (let parentID = index[current]?.parentID; parentID && !seen.has(parentID);) {
    seen.add(parentID);
    current = parentID;
    parentID = index[current]?.parentID;
  }
  return current;
}

/** A message's tokens by the kinds the report counts (see the rules above). */
function tokenUse(buckets: TokenBuckets): Pick<MessageUse, "tokens" | "tokensByType"> {
  const cachedInput = buckets.cache_read;
  const uncachedInput = buckets.input + buckets.cache_write;
  const output = buckets.output + buckets.reasoning;
  return {
    tokens: { processed: cachedInput + uncachedInput + output, cachedInput, uncachedInput, output },
    tokensByType: {
      input: buckets.input,
      cacheRead: buckets.cache_read,
      cacheWrite: buckets.cache_write,
      output,
    },
  };
}

function messageUse(buckets: TokenBuckets, price: MessagePrice): MessageUse {
  const { tokens, tokensByType } = tokenUse(buckets);
  if (price.kind !== "priced") {
    return {
      priced: false,
      tokens,
      tokensByType,
      costByType: emptyByType(),
      costUsd: 0,
      cacheSavingsUsd: 0,
    };
  }
  const { byKind } = price;
  return {
    priced: true,
    tokens,
    tokensByType,
    costByType: {
      input: byKind.input,
      cacheRead: byKind.cache_read,
      cacheWrite: byKind.cache_write,
      output: byKind.output + byKind.reasoning,
    },
    costUsd: price.usd,
    cacheSavingsUsd: price.cacheSavingsUsd,
  };
}

function entryFor<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  let value = map.get(key);
  if (value === undefined) {
    value = create();
    map.set(key, value);
  }
  return value;
}

function emptyByType(): UsageByType {
  return { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
}

function addByType(sum: UsageByType, part: UsageByType): void {
  sum.input += part.input;
  sum.cacheRead += part.cacheRead;
  sum.cacheWrite += part.cacheWrite;
  sum.output += part.output;
}

function emptyTally(): Tally {
  return { costUsd: 0, tokens: 0, unpricedTokens: 0 };
}

function addUse(tally: Tally, use: MessageUse): void {
  tally.costUsd += use.costUsd;
  tally.tokens += use.tokens.processed;
  if (!use.priced) tally.unpricedTokens += use.tokens.processed;
}

function share(part: number, whole: number): number {
  return whole > 0 ? part / whole : 0;
}

function toRow(tally: Tally, total: { costUsd: number; tokens: number }): UsageRow {
  return {
    costUsd: tally.costUsd,
    costShare: share(tally.costUsd, total.costUsd),
    tokens: tally.tokens,
    tokenShare: share(tally.tokens, total.tokens),
    unpricedTokens: tally.unpricedTokens,
  };
}

function byCostThenTokens(a: UsageRow, b: UsageRow): number {
  return b.costUsd - a.costUsd || b.tokens - a.tokens;
}

function localDays(firstMs: number, lastMs: number): string[] {
  const days: string[] = [];
  for (let dayMs = localMidnight(firstMs, 0); dayMs <= lastMs; dayMs = localMidnight(dayMs, 1)) {
    days.push(localDate(dayMs));
  }
  return days;
}

type RecentReport = { startedMs: number; report: Promise<UsageReport> };

/** Reports started in the last `REPORT_REUSE_MS`, by question (see `usageReport`). */
const recentReports = new Map<string, RecentReport>();

function isRecent(recent: RecentReport, nowMs: number): boolean {
  const ageMs = nowMs - recent.startedMs;
  return ageMs >= 0 && ageMs < REPORT_REUSE_MS;
}

/**
 * The usage report for `query` at `nowMs`. Identical questions (same database, price list,
 * configured prices, local day and query) share one history read. A request made while
 * the report is being built waits for it; a finished report answers again for 30 s, so its
 * numbers can be up to 30 s old. A failed report is not kept.
 * `options.directory` selects local OpenCode config prices. Without it, only automatic
 * matching applies; there is no current-working-directory fallback.
 */
export async function usageReport(
  query: UsageQuery,
  nowMs: number = Date.now(),
  options: { directory?: string } = {},
): Promise<UsageReport> {
  const configuredPrices =
    options.directory === undefined
      ? EMPTY_CONFIGURED_USAGE_PRICES
      : await loadConfiguredUsagePrices(options.directory);
  for (const [key, recent] of recentReports) {
    if (!isRecent(recent, nowMs)) recentReports.delete(key);
  }
  const { range, sessionID, subagents, from, to } = query;
  // A new price list (another choice or a fresh download) makes a new report.
  const { selection, meta } = activePriceList();
  const connectedPrices = connectedUsagePrices();
  const priceList = [selection, meta.generatedAt, !!connectedPrices];
  // The local day decides where the rolling ranges start: after midnight, a new report.
  const today = localDate(nowMs);
  const key = JSON.stringify([
    getOpenCodeDbPath(),
    priceList,
    configuredPrices.fingerprint,
    today,
    range,
    sessionID,
    subagents === false,
    from,
    to,
  ]);
  const recent = recentReports.get(key);
  if (recent) return recent.report;

  const report = buildUsageReport(query, nowMs, configuredPrices, connectedPrices);
  recentReports.set(key, { startedMs: nowMs, report });
  report.catch(() => {
    if (recentReports.get(key)?.report === report) recentReports.delete(key);
  });
  return report;
}

type ModelTally = {
  providerID: string;
  modelID: string;
  priced: boolean;
  tally: Tally;
  costByType: UsageByType;
  tokensByType: UsageByType;
  days: Map<string, { costUsd: number; tokens: number; priced: boolean }>;
};

async function buildUsageReport(
  query: UsageQuery,
  nowMs: number,
  configuredPrices: ConfiguredUsagePrices,
  connectedPrices: ConnectedUsagePrices | undefined,
): Promise<UsageReport> {
  const window = resolveWindow(query, nowMs);
  const dbPath = getOpenCodeDbPath();
  const sessionsIndex = await readAllSessionsIndex(dbPath);
  const sessionIDs = await sessionsToRead(query, sessionsIndex, dbPath);

  const totalTokens: UsageTokens = { processed: 0, cachedInput: 0, uncachedInput: 0, output: 0 };
  const tokensByType = emptyByType();
  const costByType = emptyByType();
  const total = emptyTally();
  let requests = 0;
  let cacheSavingsUsd = 0;
  const sessions = new Set<string>();
  const topSessionIDs = new Map<string, string>();
  const providers = new Map<string, { tally: Tally; sessions: Set<string>; requests: number }>();
  const models = new Map<string, ModelTally>();
  const days = new Map<string, Tally>();
  let firstMs = Number.POSITIVE_INFINITY;
  let lastMs = Number.NEGATIVE_INFINITY;
  let cachedDay: [dayStartMs: number, dayEndMs: number, dateStr: string] | undefined;

  const pages = readUsageMessagePages({ dbPath, ...window, sessionIDs, pageSize: PAGE_ROWS });
  for await (const page of pages) {
    for (const message of page) {
      // Storage always sets the creation time; it is what places a message on a day.
      const createdMs = message.time?.created;
      if (typeof createdMs !== "number") continue;
      const completedMs = message.time?.completed;
      const completedAssistant =
        message.role === "assistant" &&
        message.errorType !== "aborted" &&
        typeof completedMs === "number" &&
        Number.isFinite(completedMs) &&
        completedMs > 0;
      const isRequest =
        message.hasUsageMetadata === true && (completedAssistant || message.role === "compaction");
      if (isRequest) requests += 1;
      const providerID = message.providerID ?? "unknown";
      const modelID = message.modelID ?? "unknown";
      const modelKey = `${providerID}\n${modelID}`;
      const buckets = tokenBucketsFromMessage(message);
      const use = messageUse(
        buckets,
        priceMessage({ providerID: message.providerID, modelID: message.modelID }, buckets, {
          configuredPrices,
          connectedPrices,
        }),
      );
      const topSession = entryFor(topSessionIDs, message.sessionID, () =>
        topSessionID(message.sessionID, sessionsIndex),
      );
      let date: string;
      if (cachedDay && createdMs >= cachedDay[0] && createdMs < cachedDay[1]) {
        date = cachedDay[2];
      } else {
        const dayStartMs = localMidnight(createdMs, 0);
        cachedDay = [dayStartMs, localMidnight(dayStartMs, 1), localDate(createdMs)];
        date = cachedDay[2];
      }

      addUse(total, use);
      totalTokens.processed += use.tokens.processed;
      totalTokens.cachedInput += use.tokens.cachedInput;
      totalTokens.uncachedInput += use.tokens.uncachedInput;
      totalTokens.output += use.tokens.output;
      addByType(tokensByType, use.tokensByType);
      addByType(costByType, use.costByType);
      cacheSavingsUsd += use.cacheSavingsUsd;
      sessions.add(topSession);

      const provider = entryFor(providers, providerID, () => ({
        tally: emptyTally(),
        sessions: new Set<string>(),
        requests: 0,
      }));
      addUse(provider.tally, use);
      provider.sessions.add(topSession);
      if (isRequest) provider.requests += 1;
      const model = entryFor(models, modelKey, () => ({
        providerID,
        modelID,
        priced: false,
        tally: emptyTally(),
        costByType: emptyByType(),
        tokensByType: emptyByType(),
        days: new Map(),
      }));
      model.priced ||= use.priced;
      addUse(model.tally, use);
      addByType(model.costByType, use.costByType);
      addByType(model.tokensByType, use.tokensByType);
      const modelDay = entryFor(model.days, date, () => ({
        costUsd: 0,
        tokens: 0,
        priced: false,
      }));
      modelDay.priced ||= use.priced;
      modelDay.costUsd += use.costUsd;
      modelDay.tokens += use.tokens.processed;
      addUse(entryFor(days, date, emptyTally), use);
      firstMs = Math.min(firstMs, createdMs);
      lastMs = Math.max(lastMs, createdMs);
    }
    // Let the plugin's other work run before the next page: a long history must not stall it.
    await new Promise<void>((resolve) => setImmediate(resolve));
  }

  const rowTotal = { costUsd: total.costUsd, tokens: total.tokens };
  // A time window lists all its days; the other ranges the days from first to last message.
  const dayFirstMs = window.sinceMs ?? firstMs;
  const dayLastMs = window.untilMs ?? lastMs;
  const dayList = dayFirstMs <= dayLastMs ? localDays(dayFirstMs, dayLastMs) : [];

  return {
    range: query.range,
    ...(window.sinceMs === undefined ? {} : { sinceMs: window.sinceMs }),
    ...(window.untilMs === undefined ? {} : { untilMs: window.untilMs }),
    ...(query.range === "session" ? { sessionID: requireSessionID(query) } : {}),
    generatedAtMs: nowMs,
    totals: {
      costUsd: total.costUsd,
      sessions: sessions.size,
      requests,
      tokens: totalTokens,
      tokensByType,
      costByType,
      cacheSavingsUsd,
      unpricedTokens: total.unpricedTokens,
      unpricedShare: share(total.unpricedTokens, total.tokens),
    },
    providers: [...providers]
      .map(([providerID, provider]) => ({
        providerID,
        sessions: provider.sessions.size,
        requests: provider.requests,
        ...toRow(provider.tally, rowTotal),
      }))
      .sort((a, b) => byCostThenTokens(a, b) || a.providerID.localeCompare(b.providerID)),
    models: [...models.values()]
      .map((model) => ({
        providerID: model.providerID,
        modelID: model.modelID,
        priced: model.priced,
        ...toRow(model.tally, rowTotal),
        costByType: model.costByType,
        tokensByType: model.tokensByType,
        days: [...model.days]
          .map(([date, day]) => ({ date, ...day }))
          .sort((a, b) => a.date.localeCompare(b.date)),
      }))
      .sort(
        (a, b) =>
          byCostThenTokens(a, b) ||
          a.providerID.localeCompare(b.providerID) ||
          a.modelID.localeCompare(b.modelID),
      ),
    days: dayList.map((date) => ({ date, ...toRow(days.get(date) ?? emptyTally(), rowTotal) })),
  };
}

/**
 * The report with OpenCode's names for its providers, from OpenCode's provider list: each on
 * one line, and an empty name left out.
 */
export function withProviderNames(
  report: UsageReport,
  openCodeProviders: ReadonlyArray<{ id: string; name: string }>,
): UsageReport {
  const used = new Set(report.providers.map((row) => row.providerID));
  const providerNames: Record<string, string> = {};
  for (const provider of openCodeProviders) {
    const name = sanitizeSingleLineDisplayText(provider.name);
    if (used.has(provider.id) && name) providerNames[provider.id] = name;
  }
  return { ...report, providerNames };
}

type RecentSessionUsage = {
  startedMs: number;
  databaseStamp: string;
  usage: SessionTokens | undefined;
};

const recentSessionUsage = new Map<string, RecentSessionUsage>();
type SessionRead = Promise<SessionTokens | undefined>;
type PendingSessionRead = { active: SessionRead; queued?: SessionRead };
const pendingSessionReads = new Map<string, PendingSessionRead>();

// Coarse file timestamps (older Linux kernels, Windows, network folders) can give a write the
// same timestamp as the read before it, so a read that starts this soon after a write is not kept.
const SESSION_USAGE_SETTLE_MS = 2_000;

/**
 * Any database write changes `key`, including edits and changes to subagent sessions.
 * `newestChangeMs` is the latest modification or status-change time of the database and its WAL.
 */
async function usageDatabaseStamp(
  dbPath: string,
): Promise<{ key: string; newestChangeMs: number }> {
  let newestChangeNs = 0n;
  const stamps = await Promise.all(
    [dbPath, `${dbPath}-wal`].map(async (file) => {
      try {
        const info = await stat(file, { bigint: true });
        if (info.mtimeNs > newestChangeNs) newestChangeNs = info.mtimeNs;
        if (info.ctimeNs > newestChangeNs) newestChangeNs = info.ctimeNs;
        return `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return "missing";
        throw error;
      }
    }),
  );
  return { key: JSON.stringify(stamps), newestChangeMs: Number(newestChangeNs / 1_000_000n) };
}

/**
 * The tokens a session used so far, counted as the Usage tab counts them: "in" is uncached
 * input (cache writes included), "out" is output with reasoning, compactions that recorded
 * usage count, and a fork's copies of its parent's messages don't. `scope: "tree"` adds its
 * subagent sessions. `models` holds each model's input by kind for the low cache line.
 * Undefined when no message used a token, or the session or OpenCode's database can't be read.
 * Identical reads share their work for 30 s while the database and its WAL are unchanged, unless
 * the read starts within 2 s of the last write to them.
 */
export async function sessionUsage(
  sessionID: string,
  scope: Words["sessionTokens"],
): Promise<SessionTokens | undefined> {
  try {
    const dbPath = getOpenCodeDbPath();
    const key = JSON.stringify([dbPath, sessionID, scope]);
    // An active scan may already have passed a message the caller just wrote. Queue one
    // fresh stamp check for everyone arriving during it, even if the active scan fails.
    const start = (): SessionRead => {
      const read: PendingSessionRead = {
        active: readSessionUsage(key, dbPath, sessionID, scope).finally(() => {
          if (!read.queued) pendingSessionReads.delete(key);
        }),
      };
      pendingSessionReads.set(key, read);
      return read.active;
    };
    const running = pendingSessionReads.get(key);
    if (!running) return await start();
    running.queued ??= running.active.then(start, start);
    return await running.queued;
  } catch {
    return undefined;
  }
}

async function readSessionUsage(
  key: string,
  dbPath: string,
  sessionID: string,
  scope: Words["sessionTokens"],
): SessionRead {
  const nowMs = Date.now();
  for (const [recentKey, recent] of recentSessionUsage) {
    const ageMs = nowMs - recent.startedMs;
    if (ageMs < 0 || ageMs >= REPORT_REUSE_MS) recentSessionUsage.delete(recentKey);
  }
  const databaseStamp = await usageDatabaseStamp(dbPath);
  const recent = recentSessionUsage.get(key);
  if (recent?.databaseStamp === databaseStamp.key) return recent.usage;

  const usage = await buildSessionUsage(dbPath, sessionID, scope);
  if (nowMs - databaseStamp.newestChangeMs >= SESSION_USAGE_SETTLE_MS) {
    recentSessionUsage.set(key, { startedMs: nowMs, databaseStamp: databaseStamp.key, usage });
  }
  return usage;
}

async function buildSessionUsage(
  dbPath: string,
  sessionID: string,
  scope: Words["sessionTokens"],
): Promise<SessionTokens | undefined> {
  const sessionIDs = scope === "tree" ? await resolveSessionTree(sessionID, dbPath) : [sessionID];
  const total = { input: 0, cachedInput: 0, output: 0, processed: 0 };
  const models = new Map<string, SessionModelInput>();
  for await (const page of readUsageMessagePages({ dbPath, sessionIDs, pageSize: PAGE_ROWS })) {
    for (const message of page) {
      const { tokens, tokensByType } = tokenUse(tokenBucketsFromMessage(message));
      total.input += tokens.uncachedInput;
      total.cachedInput += tokens.cachedInput;
      total.output += tokens.output;
      total.processed += tokens.processed;
      if (tokensByType.input + tokensByType.cacheRead + tokensByType.cacheWrite === 0) continue;
      const modelID = message.modelID ?? "unknown";
      const model = entryFor(models, `${message.providerID ?? "unknown"}\n${modelID}`, () => ({
        modelID,
        input: 0,
        cacheRead: 0,
        cacheWrite: 0,
      }));
      model.input += tokensByType.input;
      model.cacheRead += tokensByType.cacheRead;
      model.cacheWrite += tokensByType.cacheWrite;
    }
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  if (total.processed === 0) return undefined;
  return {
    input: total.input,
    cachedInput: total.cachedInput,
    output: total.output,
    ...(models.size > 0 ? { models: [...models.values()] } : {}),
  };
}
