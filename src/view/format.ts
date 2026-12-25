/**
 * Words and numbers every quota and usage surface shows: percents, reset times, bars, amounts,
 * money, token and request counts and shares. Pure functions, shared by the TUI, the Web text and
 * the CLI. Money, token counts, request counts and shares are written the way a billing dashboard
 * writes them, always in US English, so the text is the same on every machine.
 */
import type { Pace } from "../core/pace.js";
import type { Amount, QuotaRow, SessionTokens, Words } from "../core/types.js";
import type { Settings } from "../settings/schema.js";
import { columnsOf, padEndColumns, sliceColumns } from "./columns.js";

/** Shortest decimal spelling, expanded before rounding (including 1e-7 and 1e+21). */
function decimalParts(value: number): [string, string] {
  const [mantissa, exponent] = String(Math.abs(value)).split("e");
  const [integer, fraction = ""] = mantissa.split(".");
  if (!exponent) return [integer, fraction];
  const digits = integer + fraction;
  const point = integer.length + Number(exponent);
  return point <= 0
    ? ["0", "0".repeat(-point) + digits]
    : [digits.padEnd(point, "0").slice(0, point), digits.slice(point)];
}

/** Round decimal digits half up, without losing precision to binary multiplication. */
function roundDigits(digits: string, keep: number): string {
  const head = digits.slice(0, keep);
  if ((digits[keep] ?? "0") < "5") return head;
  let i = head.length - 1;
  while (head[i] === "9") i--;
  const next = i < 0 ? "1" : head.slice(0, i) + String(Number(head[i]) + 1);
  return next + "0".repeat(head.length - i - 1);
}

function sign(value: number): string {
  return value < 0 || Object.is(value, -0) ? "-" : "";
}

/** "$1,234.56", "$0.00", and "<$0.01" for an amount above 0 that would show as $0.00. */
export function formatUsd(usd: number): string {
  const prefix = sign(usd) + "$";
  if (!Number.isFinite(usd)) return prefix + (Number.isNaN(usd) ? "NaN" : "∞");
  const [integer, fraction] = decimalParts(usd);
  const cents = roundDigits(integer + fraction.padEnd(2, "0"), integer.length + 2);
  if (usd > 0 && cents === "000") return "<$0.01";
  return prefix + groupDigits(cents.slice(0, -2)) + "." + cents.slice(-2);
}

/** Whole below 1,000, then always three significant digits: "950", "12.3K", "8.00M", "13.4B". */
export function formatTokens(count: number): string {
  const whole = Math.round(count);
  if (whole < 1000 || Number.isNaN(whole)) return String(whole);
  if (!Number.isFinite(whole)) return "∞";
  const [digits] = decimalParts(whole);
  const rounded = roundDigits(digits, 3) + "0".repeat(digits.length - 3);
  const scale = Math.min(4, Math.floor((rounded.length - 1) / 3));
  const point = rounded.length - scale * 3;
  const integer = rounded.slice(0, point);
  const fraction = point < 3 ? "." + rounded.slice(point, 3) : "";
  return (point >= 5 ? groupDigits(integer) : integer) + fraction + ["", "K", "M", "B", "T"][scale];
}

/** A request count shown exactly, with grouped digits rather than token-style compact notation. */
export function formatCount(count: number): string {
  const whole = Math.round(count);
  if (Number.isNaN(whole)) return "NaN";
  return sign(whole) + (Number.isFinite(whole) ? groupDigits(decimalParts(whole)[0]) : "∞");
}

/** A 0..1 share with one decimal: "92.5%", "5.0%", "100.0%"; "<0.1%" above 0; "0%" for 0. */
export function formatShare(share: number): string {
  if (share === 0) return "0%";
  const text = (share * 100).toFixed(1);
  return share > 0 && text === "0.0" ? "<0.1%" : `${text}%`;
}

/** The words until the server sends its own (docs/v6-build.local.md §5). */
export const DEFAULT_WORDS: Words = {
  percent: "left",
  reset: "smart",
  resetDecimals: 1,
  rowNames: "short",
  detail: "summary",
  onlyCurrentModel: false,
  customProviderPrefix: true,
  sessionTokens: "current",
};

const PERCENT_WORDS: Record<Words["percent"], string> = {
  left: "left",
  remaining: "remaining",
  bare: "",
  used: "used",
};

/** The word after a percent ("left", "used", or "" for the bare style). */
export function percentWord(words: Words): string {
  return PERCENT_WORDS[words.percent];
}

/** A raw percent left as a whole number from 0 to 100. */
function clampPercent(percent: number): number {
  return Math.max(0, Math.min(100, Math.round(percent)));
}

/**
 * The share every surface shows: the percent left as the row has it, or the percent used when
 * `words.percent` is "used". Bars, marks and percents read it, so the number and the bar agree.
 */
export function shownPercent(words: Words, percentRemaining: number): number {
  const left = clampPercent(percentRemaining);
  return words.percent === "used" ? 100 - left : left;
}

/**
 * Where a row's even-use mark sits on its bar, in percent from the left: as the row has it, or
 * turned around when `words.percent` is "used", so the mark reads like the bar's fill.
 */
export function shownEvenLeft(words: Words, evenLeft: number): number {
  return words.percent === "used" ? 100 - evenLeft : evenLeft;
}

/** "58% left", "42% used", or "58%" without the word. */
export function percentText(words: Words, percentRemaining: number, withWord: boolean): string {
  const value = shownPercent(words, percentRemaining);
  const word = withWord ? percentWord(words) : "";
  return word ? `${value}% ${word}` : `${value}%`;
}

/** The reset styles that are a time alone: every one but "percent", which adds the window's time share. */
export type DurationStyle = Exclude<Words["reset"], "percent">;

/**
 * docs/v6-plan.local.md §4.7. Zero units are dropped in every style; the past is "now".
 * "smart" rounds to the nearest: a day or more in days with one decimal ("4.5d"), from 12 hours
 * in whole hours ("23h"), below that like "exact" ("11h 35m"). A time that rounds to 24 hours
 * is "1.0d".
 */
export function formatDuration(ms: number, style: DurationStyle, decimals: number): string {
  if (!(ms > 0)) return "now";
  const minutes = Math.ceil(ms / 60_000);
  if (style === "smart" && minutes >= 720) {
    const hours = Math.round(minutes / 60);
    return hours < 24 ? `${hours}h` : `${(Math.round(minutes / 144) / 10).toFixed(1)}d`;
  }
  if (style === "decimal") {
    return minutes >= 1440
      ? `${(minutes / 1440).toFixed(decimals)}d`
      : `${(minutes / 60).toFixed(decimals)}h`;
  }
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  let parts = [days && `${days}d`, hours && `${hours}h`, rest && `${rest}m`].filter(
    (part): part is string => Boolean(part),
  );
  if (style === "short") parts = parts.slice(0, days ? 2 : 1);
  return parts.join(style === "compact" ? "" : " ");
}

/**
 * How old a provider's rows are, from `okAtMs` (its last good check), for the Limits tabs, where
 * you can refresh: "checked just now" under a minute (and for a time ahead of `nowMs`), else
 * "checked 4 min ago", "checked 2 h ago", "checked 3 d ago", rounded down. Undefined before
 * the provider's first good check.
 */
export function checkedAgoText(okAtMs: number | undefined, nowMs: number): string | undefined {
  if (okAtMs === undefined) return undefined;
  const minutes = Math.floor((nowMs - okAtMs) / 60_000);
  if (minutes < 1) return "checked just now";
  if (minutes < 60) return `checked ${minutes} min ago`;
  if (minutes < 1440) return `checked ${Math.floor(minutes / 60)} h ago`;
  return `checked ${Math.floor(minutes / 1440)} d ago`;
}

/** A time in its largest unit ("28d", "2h", "40m"); "now" for the past. The "percent" reset style uses it. */
export function largestUnit(ms: number): string {
  return formatDuration(ms, "short", 0).split(" ")[0] as string;
}

export type BarShape = Settings["layout"]["bar"];

const BAR_CHARACTERS: Record<Exclude<BarShape, "none">, [string, string]> = {
  blocks: ["█", "░"],
  "rounded-blocks": ["█", "░"],
  shades: ["▓", "░"],
  "rounded-shades": ["▓", "░"],
  line: ["━", "─"],
  squares: ["■", "□"],
  dots: ["●", "○"],
};

export function roundedBar(shape: BarShape): boolean {
  return shape === "rounded-blocks" || shape === "rounded-shades";
}

/** A bar in two parts (filled, empty), so each can have its own color; `percentRemaining` is the share the bar shows. */
export function barParts(
  shape: BarShape,
  percentRemaining: number,
  width: number,
): [string, string] {
  if (shape === "none" || width <= 0) return ["", ""];
  const [full, empty] = BAR_CHARACTERS[shape];
  const filled = Math.round((clampPercent(percentRemaining) / 100) * width);
  const left = full.repeat(filled);
  const right = empty.repeat(width - filled);
  if (width < 2 || !roundedBar(shape)) return [left, right];
  // Replace the outside cells before splitting at the fill boundary so each cap keeps its color.
  const capped = `\uE0B6${(left + right).slice(1, -1)}\uE0B4`;
  return [capped.slice(0, filled), capped.slice(filled)];
}

/**
 * The cell of a bar `width` cells wide where even use would be (the ┃ even-use mark): `evenLeft` is the
 * percent even use leaves now (`core/pace.ts`).
 */
export function evenUseCell(evenLeft: number, width: number): number {
  return Math.max(0, Math.min(width - 1, Math.round((evenLeft / 100) * width)));
}

export type Level = "good" | "warning" | "low";
export type Thresholds = { warningBelow: number; lowBelow: number };

/** Plenty left, getting low, or almost out; "almost out" wins where both would. */
export function levelOf(percentRemaining: number, thresholds: Thresholds): Level {
  const left = clampPercent(percentRemaining);
  if (left < thresholds.lowBelow) return "low";
  return left < thresholds.warningBelow ? "warning" : "good";
}

/**
 * The level for a pace: "good" at or under even use, "warning" up to 5 points faster, "low"
 * faster than that. At a window's start even use leaves about 100%, so an untouched limit is
 * on track; it reads as good, not as a warning. Before a tenth of the window has passed, one
 * burst of use reads as fast, so a fast pace gives no level and the row keeps the share-left
 * colors: a nearly used-up limit is still "low" then.
 */
export function paceLevel(pace: Pace, percentRemaining: number): Level | undefined {
  if (pace.kind === "spare") return "good";
  if (pace.kind === "on_track") {
    return clampPercent(percentRemaining) >= pace.evenLeft ? "good" : "warning";
  }
  return pace.early ? undefined : "low";
}

/**
 * The level a row's bar shows: with `levelBy` "pace", its level by pace when it has one; else
 * the level of its percent left.
 */
export function barLevel(
  colors: Thresholds & { levelBy: Settings["colors"]["levelBy"] },
  percentRemaining: number,
  paceLevel?: Level,
): Level {
  return colors.levelBy === "pace" && paceLevel ? paceLevel : levelOf(percentRemaining, colors);
}

function groupDigits(integer: string): string {
  return integer.replace(/\B(?=(\d{3})+(?!\d))/gu, ",");
}

/** Round the provider's non-negative decimal without converting it to a floating-point number. */
function codexCreditText(decimal: string): string {
  const [whole = "0", fraction = ""] = decimal.split(".");
  const digits = roundDigits(whole + fraction.padEnd(2, "0"), whole.length + 2);
  if (/^0+$/u.test(digits) && /[1-9]/u.test(fraction)) return "<0.01";
  return `${groupDigits(digits.slice(0, -2))}.${digits.slice(-2)}`;
}

/**
 * "$12.40", "12.40 EUR", "1 request", "1,200 requests", "30 nano". A count unit is one word
 * ("request"); it is plural for every number but 1, and the plain "unit" is not shown.
 */
export function amountText(amount: Amount): string {
  const { unit } = amount;
  if (unit.kind === "currency") {
    const value = Number(amount.decimal);
    const sign = value < 0 ? "-" : "";
    const [integer = "0", cents = "00"] = Math.abs(value).toFixed(2).split(".");
    const money = `${groupDigits(integer)}.${cents}`;
    return unit.code === "USD" ? `${sign}$${money}` : `${sign}${money} ${unit.code}`;
  }
  const [integer = "0", fraction] = amount.decimal.replace(/^-/u, "").split(".");
  const sign = amount.decimal.startsWith("-") ? "-" : "";
  const number = `${sign}${groupDigits(integer)}${fraction ? `.${fraction}` : ""}`;
  if (unit.kind === "custom") return `${number} ${unit.symbol}`;
  if (unit.unit === "unit") return number;
  return `${number} ${integer === "1" && !fraction ? unit.unit : `${unit.unit}s`}`;
}

export function localExpiry(iso: string): string {
  const date = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function resetCreditText(
  row: QuotaRow,
  format: Settings["sidebar"]["resetCredits"],
  separator: string,
  words: Words,
  nowMs: number,
): string {
  const count = row.amount ? amountText(row.amount) : "";
  if (format === "count" || format === "off") return count;
  const next = row.resetCreditExpiries?.find((iso) => Date.parse(iso) > nowMs);
  if (!next) return count;
  if (format === "countdown") {
    const style = words.reset === "percent" ? "short" : words.reset;
    return count + separator + formatDuration(Date.parse(next) - nowMs, style, words.resetDecimals);
  }
  const date = localExpiry(next);
  if (format === "expiry") return count + separator + date.slice(0, 10);
  return count + separator + date.slice(5, format === "compact" ? 10 : undefined);
}

/** The value of a row without a percent: its text, amount, used/limit, or yes/no. */
export function rowValueText(row: QuotaRow, codexCredits?: "compact"): string {
  if (row.text !== undefined) return row.text;
  if (row.amount) {
    if (row.id === "openai.reset_credits") {
      const next = row.resetCreditExpiries?.[0];
      return amountText(row.amount) + (next ? ` · exp ${localExpiry(next).slice(0, 10)}` : "");
    }
    if (
      row.id === "openai.codex_credits" &&
      row.type === "balance" &&
      row.amount.unit.kind === "count" &&
      row.amount.unit.unit === "credit"
    ) {
      const amount = codexCreditText(row.amount.decimal);
      if (codexCredits === "compact") return amount;
      return `${amount} ${amount === "1.00" ? "credit" : "credits"} left`;
    }
    const amount = amountText(row.amount);
    if (row.type === "balance") return `${amount} left`;
    return row.type === "usage" ? `${amount} used` : amount;
  }
  if (row.remaining) return `${amountText(row.remaining)} left`;
  if (row.used && row.limit) return `${amountText(row.used)}/${amountText(row.limit)}`;
  if (row.used) return `${amountText(row.used)} used`;
  if (row.flag !== undefined) return row.flag ? "Enabled" : "Disabled";
  return "";
}

/** "12.3K (1.20K) in · 2.10K out", with cached input only when it is non-zero. */
export function sessionTokensText(tokens: SessionTokens): string {
  const cached = tokens.cachedInput > 0 ? ` (${formatTokens(tokens.cachedInput)})` : "";
  return `${formatTokens(tokens.input)}${cached} in · ${formatTokens(tokens.output)} out`;
}

/** A model's cache hit can be low once it read this many input tokens. */
const LOW_CACHE_MIN_INPUT_TOKENS = 200_000;
/** A cache hit below this share is low. */
const LOW_CACHE_HIT_BELOW = 0.5;
export const LOW_CACHE_MARK = "⚠";

/** A model's input tokens by kind: new input, cache reads and cache writes. */
export type InputTokens = { input: number; cacheRead: number; cacheWrite: number };

/** The share of a model's input tokens read from the cache. */
export type CacheHit = {
  /** Cache reads ÷ all input tokens. */
  share: number;
  /** Whole percents, rounded down so a low cache hit never reads "50%": "35%". */
  text: string;
  /** At least 200K input tokens: enough to tell a good cache hit from a low one. */
  judged: boolean;
  /** Judged, and less than half of the input tokens read from the cache. */
  low: boolean;
};

/**
 * The cache hit of `tokens`; undefined without input tokens, or without cache reads and cache
 * writes (the provider reports no cache numbers).
 */
export function cacheHit(tokens: InputTokens): CacheHit | undefined {
  const allInput = tokens.input + tokens.cacheRead + tokens.cacheWrite;
  if (allInput <= 0 || tokens.cacheRead + tokens.cacheWrite <= 0) return undefined;
  const share = tokens.cacheRead / allInput;
  const judged = allInput >= LOW_CACHE_MIN_INPUT_TOKENS;
  return {
    share,
    text: `${Math.floor((tokens.cacheRead * 100) / allInput)}%`,
    judged,
    low: judged && share < LOW_CACHE_HIT_BELOW,
  };
}

/**
 * `text` cut to `width` terminal columns with "…" ("Copilot…", not "Copilot …"), else padded
 * to it. Wide characters count two columns and are never split.
 */
export function fit(text: string, width: number): string {
  if (width <= 0) return "";
  const cut = columnsOf(text) > width ? `${sliceColumns(text, width - 1).trimEnd()}…` : text;
  return padEndColumns(cut, width);
}
