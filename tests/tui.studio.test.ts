import { describe, expect, it } from "vite-plus/test";
import type { QuotaSnapshot } from "../src/core/types.js";
import { SIDEBAR_DIVIDER_ID } from "../src/settings/display.js";
import { defaultSettings } from "../src/settings/schema.js";
import { previewSnapshot, regionAt, studioCanvas } from "../src/tui/window/studio-canvas.js";
import { studioColumns } from "../src/tui/window/studio-layout.js";
import {
  flipPanel,
  hideItem,
  inspector,
  offlineIds,
  placeItem,
  resume,
  searchStudio,
  studioFor,
  switchSurface,
  type Item,
  type Studio,
} from "../src/tui/window/studio-model.js";
import { surfaceEditor } from "../src/tui/window/surface-editor.js";
import { columnsOf } from "../src/view/columns.js";
import { COLOR_ROLES } from "../src/view/presets.js";
import {
  lineText,
  sidebarPanel,
  statusLayout,
  statusLineInput,
  toastInput,
  toastLines,
} from "../src/view/text.js";
import { providerSnapshot, quotaRow } from "./helpers/fake-answers.js";

const now = Date.UTC(2026, 10, 23);
const snapshot: QuotaSnapshot = {
  version: 6,
  generatedAtMs: now,
  serverId: "studio",
  revision: 1,
  resetNotices: [],
  providers: [
    providerSnapshot("ext-a", "提供者", [
      quotaRow("ext-a.work.day", {
        label: "Daily",
        window: "day",
        percentRemaining: 80,
        account: "Work",
      }),
      quotaRow("ext-a.work.week", {
        label: "Weekly",
        window: "week",
        percentRemaining: 61,
        account: "Work",
      }),
    ]),
    providerSnapshot("b", "Beta", [
      quotaRow("b.5h", { percentRemaining: 44, window: "five_hour" }),
    ]),
    providerSnapshot("c", "Gamma", [quotaRow("c.week", { percentRemaining: 10, window: "week" })]),
  ],
};
const provider = (id: string): Item => ({ kind: "provider", id });
const row = (id: string): Item => ({ kind: "row", owner: "ext-a", id: "ext-a.work." + id });
const divider = (slot: number): Item => ({ kind: "divider", slot });
const insert = { kind: "insert" } as const;
const D = SIDEBAR_DIVIDER_ID;
function model(studio: Studio = studioFor(), settings = defaultSettings(), width = 37) {
  return studioCanvas(snapshot, settings, studio, width, now);
}

describe("Customize", () => {
  it("splits at 92 terminal columns, stacking the inspector below the mock on narrower terminals", () => {
    const wide = studioColumns(92 - 10, 36);
    expect(wide.split).toBe(true);
    expect(wide.left + 2 * wide.gap + 1 + wide.right).toBe(82);
    expect(wide.canvas).toBe(36);
    expect(studioColumns(91 - 10, 36)).toMatchObject({ split: false, canvas: 36, right: 81 });
    expect(studioColumns(33, 36)).toMatchObject({ split: false, canvas: 27, left: 33, right: 33 });
  });
  it("flips the mock in place without changing the surface show settings", () => {
    const studio = studioFor();
    const collapsed = flipPanel(studio);
    expect(collapsed.surface).toBe("collapsed");
    expect(flipPanel(collapsed)).toEqual(studio);
    expect(switchSurface({ ...collapsed, preview: "Error" }, "toast").preview).toBe("Error");
    expect(resume({ state: "confirm", back: { state: "colors" } })).toEqual({ state: "colors" });
    expect(
      resume({ state: "search", query: "test", cursor: 1, back: { state: "presets" } }),
    ).toEqual({ state: "presets" });
    expect(resume({ state: "drag", source: insert })).toEqual({ state: "browse" });
  });
  it.each(["sidebar", "collapsed"] as const)(
    "keeps production %s text and segment colors at the measured width",
    (surface) => {
      const settings = defaultSettings();
      settings.layout.bar = "rounded-shades";
      settings.sidebar.providerOrder = [D, "ext-a", D, "c"];
      const canvas = model(studioFor(surface), settings);
      const panel = sidebarPanel(snapshot, settings, {
        open: surface === "sidebar",
        width: 37,
        nowMs: now,
      });
      expect(lineText(canvas.rows[0].line)).toBe(panel.title);
      expect(canvas.rows.slice(1).map((r) => r.line)).toEqual(panel.lines);
      for (const { line, regions } of canvas.rows) {
        if (line.id) expect(regions.at(-1)?.end).toBe(columnsOf(lineText(line)));
      }
    },
  );
  it("inserts independent breaks under the title and between providers, then moves and removes just one", () => {
    const settings = defaultSettings();
    const { placement } = model();
    const first = placeItem(settings, "sidebar", placement, insert, 1);
    const second = placeItem(first, "sidebar", placement, insert, provider("b"));
    expect(second.sidebar.providerOrder).toEqual([D, "ext-a", D, "b", "c"]);
    const indices = model(studioFor(), second).rows.flatMap((r) =>
      r.regions.filter((cell) => cell.part === "separator").map((cell) => cell.item),
    );
    expect(indices).toEqual([divider(0), divider(2)]);
    const moved = placeItem(second, "sidebar", placement, divider(2), provider("c"));
    expect(moved.sidebar.providerOrder).toEqual([D, "ext-a", "b", D, "c"]);
    expect(placeItem(moved, "sidebar", placement, divider(3), -1)).toEqual(second);
    expect(hideItem("sidebar", divider(3))(moved).sidebar.providerOrder).toEqual([
      D,
      "ext-a",
      "b",
      "c",
    ]);
    expect(placeItem(settings, "toast", placement, insert, 1)).toBe(settings);
  });
  it.each(["sidebar", "collapsed", "toast", "statusLine"] as const)(
    "uses the same %s destinations for drag and keyboard, preserving offline and hidden slots",
    (surface) => {
      const settings = defaultSettings();
      settings[surface].providerOrder = ["ext-a", "ext-away", "b", "c"];
      settings[surface].hidden = ["b", "ext-unknown"];
      settings[surface].rowOrder = {
        "ext-absent": ["ext-absent.work.week"],
        "ext-a": ["ext-a.work.day", "ext-a.work.old", "ext-a.work.week"],
      };
      const { placement } = model(studioFor(surface), settings);
      const drag = placeItem(settings, surface, placement, provider("ext-a"), provider("c"));
      expect(drag[surface].providerOrder).toEqual(["c", "ext-away", "b", "ext-a"]);
      expect(placeItem(settings, surface, placement, provider("ext-a"), 1)).toEqual(drag);
      expect(offlineIds(drag, surface, snapshot)).toEqual([
        "ext-away",
        "ext-unknown",
        "ext-absent",
        "ext-absent.work.week",
        "ext-a.work.old",
      ]);
      const hidden = hideItem(surface, provider("ext-a"))(drag);
      expect(model(studioFor(surface), hidden).placement.providers).toEqual(["c"]);
      expect(surfaceEditor(surface, snapshot).toggleHidden("ext-a")(hidden)).toEqual(drag);
      const reordered = placeItem(settings, surface, placement, row("day"), row("week"));
      expect(reordered[surface].rowOrder["ext-a"]).toEqual([
        "ext-a.work.week",
        "ext-a.work.old",
        "ext-a.work.day",
      ]);
      expect(
        placeItem(settings, surface, placement, row("day"), {
          kind: "row",
          owner: "c",
          id: "c.week",
        }),
      ).toBe(settings);
    },
  );
  it("keeps hidden rows in their original slot through a move and a rename", () => {
    const settings = defaultSettings();
    const edit = surfaceEditor("sidebar", snapshot);
    const renamed = edit.rename("ext-a.work.day")!.apply("My day")(settings);
    const hidden = hideItem("sidebar", row("day"))(renamed);
    expect(model(studioFor(), hidden).placement.rows.get("ext-a")).toEqual(["ext-a.work.week"]);
    expect(edit.toggleHidden("ext-a.work.day")(hidden)).toEqual(renamed);
    expect(edit.rename("ext-a.work.day")!.apply("")(renamed)).toEqual(settings);
  });
  it.each(["grouped", "detailed"] as const)(
    "matches %s toast lines and keeps every continuation attached to its row",
    (layout) => {
      const settings = defaultSettings();
      settings.toast.layout = layout;
      const canvas = model(studioFor("toast"), settings, 49);
      expect(canvas.rows.map((r) => r.line)).toEqual(
        toastLines(toastInput(snapshot, settings, { width: 49, nowMs: now })),
      );
      expect(
        canvas.rows.filter((r) => r.line.id === "ext-a.work.day").map((r) => r.regions[0].item),
      ).toEqual(layout === "grouped" ? [row("day")] : [row("day"), row("day")]);
    },
  );
  it("replaces the overflow marker with more accounts in a wider status preview", () => {
    const settings = defaultSettings();
    const studio = studioFor("statusLine");
    const line = (width: number) => lineText(model(studio, settings, width).rows[0].line);
    expect(line(20)).toMatch(/\+\d+ ›$/u);
    settings.statusLine.position = "above";
    expect(line(120)).not.toContain("›");
    expect(line(20)).toMatch(/\+\d+ ›$/u);
  });
  it("uses terminal cells to locate status pills, separators and overflow arrows", () => {
    const settings = defaultSettings();
    const studio = studioFor("statusLine");
    const { rows } = model(studio, settings, 120);
    const layout = statusLayout(statusLineInput(snapshot, settings, now), 120, 0, "auto");
    expect(lineText(rows[0].line)).toBe(layout.shown.map(lineText).join(settings.layout.separator));
    const boundary = columnsOf(lineText(layout.shown[0]));
    expect(regionAt(rows[0], boundary - 1)?.item).toEqual(provider("ext-a"));
    expect(regionAt(rows[0], boundary)?.part).toBe("separator");
    expect(regionAt(rows[0], boundary + 3)?.item).toEqual(provider("b"));
    const simulated = model({ ...studio, overflow: "simulate" }, settings, 120);
    expect(simulated.rows[0].regions.filter((r) => r.part === "arrows").map((r) => r.step)).toEqual(
      [-1, 1],
    );
    expect(model({ ...studio, start: 1 }, settings, 24).rows[0].regions[0].step).toBe(-1);
  });
  it("scrolls through every account while keeping one move slot per provider", () => {
    const multi = structuredClone(snapshot);
    multi.providers[0]!.rows.push(
      quotaRow("ext-a.home.day", { account: "Home", percentRemaining: 80 }),
    );
    const canvas = studioCanvas(
      multi,
      defaultSettings(),
      { ...studioFor("statusLine"), overflow: "simulate", start: 3 },
      80,
      now,
    );
    expect(canvas.statusProviders).toEqual(["ext-a", "ext-a", "b", "c"]);
    expect(canvas.placement.providers).toEqual(["ext-a", "b", "c"]);
    expect(canvas.rows[0].regions[1].item).toEqual(provider("c"));
  });
  it("simulates all preview states without modifying snapshots, settings or real percentages", () => {
    const settings = defaultSettings();
    const original = structuredClone({ snapshot, settings });
    expect(previewSnapshot(snapshot, "Live", settings.colors)).toBe(snapshot);
    for (const [preview, percent] of [
      ["Warning", 35],
      ["Low", 10],
    ] as const) {
      const mock = model({ ...studioFor(), preview }, settings);
      expect(
        mock.rows
          .flatMap((r) => r.line.segments)
          .filter((segment) => segment.role === "percent")
          .map((segment) => segment.percent),
      ).toEqual([percent, percent, percent, percent]);
    }
    expect(
      model({ ...studioFor(), preview: "Error" }, settings).rows.some((r) =>
        r.regions.some((cell) => cell.part === "error"),
      ),
    ).toBe(true);
    expect(previewSnapshot(snapshot, "Error", settings.colors).providers[0]?.error?.code).toBe(
      "timeout",
    );
    expect({ snapshot, settings }).toEqual(original);
  });
  it("opens the applicable inspector, drawer or toast trigger from search", () => {
    const studio = studioFor();
    expect(searchStudio(studio, "layout", "layout.barWidth").studio.target.part).toBe("bar");
    expect(searchStudio(studio, "toast", "toast.afterReply").studio.triggers).toBe("open");
    expect(
      searchStudio(studio, "sidebar", "line:ext-a.work.day", snapshot).studio.target.item,
    ).toEqual(row("day"));
    expect(searchStudio(studio, "layout", "preset.words").interaction.state).toBe("presets");
    for (const role of COLOR_ROLES) {
      expect(searchStudio(studio, "colors", "colors." + role).interaction.state).toBe("colors");
      expect(
        inspector(["good", "warning", "low"].includes(role) ? "bar" : role, "sidebar"),
      ).toContain("colors." + role);
    }
  });

  it.each(["sidebar", "collapsed", "statusLine", "toast"] as const)(
    "previews an external-only error on %s",
    (surface) => {
      const only = { ...snapshot, providers: [snapshot.providers[0]!] };
      const canvas = studioCanvas(
        only,
        defaultSettings(),
        { ...studioFor(surface), preview: "Error" },
        60,
        now,
      );
      expect(
        canvas.rows.flatMap((row) => row.regions).some((region) => region.part === "error"),
      ).toBe(true);
      expect(only.providers[0].error).toBeUndefined();
    },
  );
});
