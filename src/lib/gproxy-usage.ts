/**
 * The pure parse core of a GProxy usage reply: the open-window shape, its stable keys and its
 * samples. No HTTP, config, cache or row building — those stay in the provider adapter.
 */
import { createHash } from "node:crypto";

import { clamp, filter, map, transform, uniqBy } from "lodash-es";
import { z } from "zod";

import { isIsoTime } from "../core/validate.js";
import { sanitizeSingleLineDisplayText } from "./display-sanitize.js";

/** A kept `windowId` key segment is at most this long; a hashed one is shorter. */
const KEY_SEGMENT_MAX = 48;
/** Marks a hashed `windowId` key segment, keeping it apart from a kept ASCII one. */
const HASH_KEY_PREFIX = "h";

/**
 * One open cycle's sample as a value, a broken sample, or none. A null `usedPercent` is "none"; a
 * present value that is not a clean decimal is "malformed"; otherwise the bounded fractional
 * remaining `100 − used`, clamped to [0..100] without rounding. The reset time rides with the value
 * and is present only when `endsAtMs` is a valid integer in date range.
 */
type OpenWindowSample =
  | { kind: "value"; remaining: number; resetsAt?: string }
  | { kind: "none" }
  | { kind: "malformed" };

/**
 * A kept key segment must be ASCII of reasonable length, and never look like a hashed one, so the
 * two segment kinds stay distinguishable. Ids outside it are not rejected — the reply is valid —
 * they just never ride along literally.
 */
const windowIdSchema = z
  .string()
  .max(KEY_SEGMENT_MAX)
  .regex(/^[A-Za-z0-9_-]+$/u)
  .refine((id) => !/^h[A-Za-z0-9_-]{43}$/u.test(id));

/**
 * A stable `window.<segment>` key for one `windowId`, independent of the order it is seen in. An
 * ASCII segment of reasonable length is kept as-is; anything else is hashed so two different ids
 * never share a segment and no segment carries a dot the ledger would split.
 */
function windowKey(windowId: string): string {
  const key = windowIdSchema.safeParse(windowId).success
    ? windowId
    : HASH_KEY_PREFIX + createHash("sha256").update(windowId).digest("base64url");
  return `window.${key}`;
}

/** The decimal grammar of a clean `usedPercent`: trimmed, then a finite number, never NaN. */
const percentSchema = z
  .string()
  .trim()
  .regex(/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/u)
  .transform(Number)
  .pipe(z.number());

/** The reset ISO time schema: an integer in date range, or undefined without a reset time. */
const resetAtSchema = z
  .int()
  .pipe(z.coerce.date())
  .transform((date) => date.toISOString())
  .refine(isIsoTime);

/**
 * One open cycle's sample as a value with its bounded remaining (and reset time), a broken sample,
 * or none. A null `usedPercent` is "none"; a present value that is not a clean decimal is
 * "malformed"; otherwise the remaining `100 − used`.
 */
function normalizeSample(usedPercent: string | null, ends: number | null): OpenWindowSample {
  if (usedPercent === null) return { kind: "none" };
  const result = percentSchema.safeParse(usedPercent);
  if (!result.success) return { kind: "malformed" };
  const resetsAt = resetAtSchema.safeParse(ends).data;
  const remaining = clamp(100 - result.data, 0, 100);
  return {
    kind: "value",
    remaining,
    ...(resetsAt ? { resetsAt } : {}),
  };
}

/**
 * One printable, single-line label within `maxCodePoints`. Sanitizes, truncates by Unicode code
 * points (so a long or surrogate-heavy id fits the validator's limit without splitting a character)
 * and falls back when it would otherwise clean to empty.
 */
export function boundedGproxyLabel(value: string, maxCodePoints: number, fallback: string): string {
  const clean = sanitizeSingleLineDisplayText(value);
  return clean ? [...clean].slice(0, maxCodePoints).join("") : fallback;
}

/**
 * Every cycle is shape-checked. Open `windowId`s are unique per account, and credential ids are
 * unique across the reply. Extra fields are ignored; `id` is checked for being non-blank without
 * trimming it for output.
 */
const timestampSchema = z.number().nullable();
const cycleSchema = z.object({
  windowId: z.string(),
  closedAtMs: timestampSchema,
  endsAtMs: timestampSchema,
  sample: z
    .object({
      usedPercent: z.string().nullable(),
    })
    .nullable(),
});
function hasUniqueOpenWindows(cycles: readonly z.output<typeof cycleSchema>[]): boolean {
  const open = filter(cycles, ({ closedAtMs }) => closedAtMs === null);
  return uniqBy(open, "windowId").length === open.length;
}

const accountSchema = z.object({
  credential: z.object({
    id: z.string().refine((id) => Boolean(id.trim())),
    label: z.string().nullable(),
  }),
  cycles: z.array(cycleSchema).refine(hasUniqueOpenWindows, {
    error: "Duplicate open window id",
  }),
});

function hasUniqueCredentials(accounts: readonly z.output<typeof accountSchema>[]): boolean {
  return uniqBy(accounts, "credential.id").length === accounts.length;
}

function normalizeAccounts(accounts: readonly z.output<typeof accountSchema>[]) {
  return map(accounts, ({ credential, cycles }) => ({
    credential,
    windows: map(
      filter(cycles, ({ closedAtMs }) => closedAtMs === null),
      ({ windowId, endsAtMs, sample }) => ({
        key: windowKey(windowId),
        windowId,
        sample: normalizeSample(sample?.usedPercent ?? null, endsAtMs),
      }),
    ),
  }));
}

/** Validates the full usage reply and returns accounts with their open windows in reply order. */
export const gproxyUsageSchema = z
  .array(accountSchema)
  .refine(hasUniqueCredentials, { error: "Duplicate credential id" })
  .transform(normalizeAccounts);

/** One credential and its open windows, in the reply's order. */
export type OpenAccount = z.output<typeof gproxyUsageSchema>[number];

/**
 * The HTTP twin of an array validation: the items are checked one by one and traversal stops at the
 * first invalid element, so a huge malformed array costs one issue instead of one per element. The
 * pushed issue carries no copy of the item's own diagnostics or raw input.
 */
function validateArrayItems<S extends z.ZodType>(itemSchema: S) {
  return z.custom<unknown[]>(Array.isArray).transform((values, ctx) => {
    const items: z.output<S>[] = [];
    return transform(
      values,
      (parsed, value, index) => {
        const item = itemSchema.safeParse(value);
        if (item.success) {
          parsed.push(item.data);
        } else {
          ctx.issues.push({
            code: "custom",
            path: [index],
            input: undefined,
          });
          return false;
        }
      },
      items,
    );
  });
}

const httpAccountSchema = accountSchema.extend({
  cycles: validateArrayItems(cycleSchema).refine(hasUniqueOpenWindows, {
    error: "Duplicate open window id",
  }),
});

/**
 * The usage reply validation for the HTTP transport: the same accepted input and the same
 * normalized `OpenAccount[]` output as `gproxyUsageSchema`, but the structural array traversal
 * stops at the first invalid element at both the accounts and the cycles levels, since HTTP only
 * reports `bad_response` and never reads the issue list.
 */
export const gproxyHttpUsageSchema = validateArrayItems(httpAccountSchema)
  .refine(hasUniqueCredentials, {
    error: "Duplicate credential id",
  })
  .transform(normalizeAccounts);
