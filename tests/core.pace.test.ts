import { describe, expect, it } from "vite-plus/test";
import { paceOf, workdaysEvenLeft } from "../src/core/pace.js";
import type { QuotaRow } from "../src/core/types.js";
import { quotaRow } from "./helpers/fake-answers.js";

const NOW = Date.parse("2026-10-10T12:00:00.000Z");
const MINUTE = 60_000;
const at = (minutes: number) => new Date(NOW + minutes * MINUTE).toISOString();

/** A 5-hour row; by default half of its window has passed, so even use leaves 50%. */
const row = (fields: Partial<QuotaRow> = {}) =>
  quotaRow("anthropic.five_hour", {
    label: "5h",
    window: "five_hour",
    resetsAt: at(150),
    ...fields,
  });

describe("core/pace", () => {
  it.each([
    { name: "far above even use", left: 80, kind: "spare" },
    { name: "just above even use", left: 54, kind: "on_track" },
    { name: "just below even use", left: 46, kind: "on_track" },
    { name: "below even use", left: 30, kind: "fast", runsOutInMs: (30 / 70) * 150 * MINUTE },
    { name: "nothing left", left: 0, kind: "fast" },
    { name: "over quota", left: -5, kind: "fast" },
  ])("$name ($left% left at half time) is $kind", ({ left, kind, runsOutInMs }) => {
    expect(paceOf(row({ percentRemaining: left }), NOW)).toEqual({
      evenLeft: 50,
      kind,
      ...(runsOutInMs === undefined ? {} : { runsOutInMs }),
    });
  });

  it("gives no run-out time before a tenth of the window has passed", () => {
    // 20 of 300 minutes passed: even use leaves about 93%.
    const pace = paceOf(row({ percentRemaining: 50, resetsAt: at(280) }), NOW);
    expect(pace?.kind).toBe("fast");
    expect(pace?.early).toBe(true);
    expect(pace?.runsOutInMs).toBeUndefined();
    expect(pace?.evenLeft).toBeCloseTo((280 / 300) * 100);
  });

  it("uses the row's own window start over the window's length", () => {
    const pace = paceOf(
      row({ percentRemaining: 50, window: "week", windowStartedAt: at(-60), resetsAt: at(60) }),
      NOW,
    );
    expect(pace).toEqual({ evenLeft: 50, kind: "on_track" });
  });

  it.each([
    { name: "a row without a percent", fields: { percentRemaining: undefined } },
    { name: "a row without a reset", fields: { resetsAt: undefined } },
    { name: "a row without a known window", fields: { window: undefined } },
    { name: "a window that already reset", fields: { resetsAt: at(-1) } },
    { name: "a window that has not started", fields: { windowStartedAt: at(10) } },
  ])("has no pace for $name", ({ fields }) => {
    expect(paceOf(row({ percentRemaining: 40, ...fields }), NOW)).toBeUndefined();
  });

  describe("workdays mark", () => {
    // The tests run in UTC (tests/setup.ts). 2026-10-05 is a Monday, 2026-10-08 a Thursday.
    const week = (start: string, fields: Partial<QuotaRow> = {}) =>
      quotaRow("anthropic.week", {
        label: "7d",
        window: "week",
        percentRemaining: 40,
        resetsAt: new Date(Date.parse(start) + 7 * 24 * 60 * MINUTE).toISOString(),
        ...fields,
      });

    it.each([
      { name: "Monday's start", start: "2026-10-05", now: "2026-10-05T00:00Z", left: 100 },
      { name: "Wednesday noon", start: "2026-10-05", now: "2026-10-07T12:00Z", left: 50 },
      { name: "Friday's end", start: "2026-10-05", now: "2026-10-10T00:00Z", left: 0 },
      { name: "the weekend", start: "2026-10-05", now: "2026-10-11T18:00Z", left: 0 },
      // Thursday to Thursday: Thursday and Friday pass, then the mark stands over the weekend.
      {
        name: "Saturday, after Thursday's start",
        start: "2026-10-08",
        now: "2026-10-10T09:00Z",
        left: 60,
      },
      {
        name: "Sunday, after Thursday's start",
        start: "2026-10-08",
        now: "2026-10-11T21:00Z",
        left: 60,
      },
      {
        name: "Monday noon, after Thursday's start",
        start: "2026-10-08",
        now: "2026-10-12T12:00Z",
        left: 50,
      },
    ])("leaves $left% at $name", ({ start, now, left }) => {
      const nowMs = Date.parse(now);
      expect(workdaysEvenLeft(week(`${start}T00:00Z`), nowMs)).toBeCloseTo(left);
    });

    it("counts a window that does not start at midnight by the hour", () => {
      // Monday 12:00 to Monday 12:00: by Tuesday 12:00, one of five workdays has passed.
      const row = week("2026-10-05T12:00Z");
      expect(workdaysEvenLeft(row, Date.parse("2026-10-06T12:00Z"))).toBeCloseTo(80);
    });

    it.each([
      { name: "a 5-hour row", fields: { window: "five_hour" as const } },
      { name: "a row without a percent", fields: { percentRemaining: undefined } },
      { name: "a row without a reset", fields: { resetsAt: undefined } },
    ])("has no workdays mark for $name", ({ fields }) => {
      const nowMs = Date.parse("2026-10-07T12:00Z");
      expect(workdaysEvenLeft(week("2026-10-05T00:00Z", fields), nowMs)).toBeUndefined();
    });
  });
});
