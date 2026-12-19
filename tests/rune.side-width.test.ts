import { describe, expect, it } from "vite-plus/test";
import { widthStep, type SideState, type SideWidths } from "../src/rune/side-width.js";

function windowWidths() {
  let held: SideState = { state: "unseen" };
  let widths: SideWidths = { quota: 0, other: 0 };
  return {
    expand() {
      held = { state: "expanding" };
    },
    measure(shows: "quota" | "compact" | "other", width: number, event?: "settled") {
      const step = widthStep(held, widths, shows, width, event);
      held = step.held;
      widths = step.widths;
      return step.resize;
    },
    widths: () => widths,
  };
}

describe("Rune side panel width", () => {
  it("waits for layout, ignores repeated frames and treats clamping as an acknowledgement", () => {
    const { measure, widths } = windowWidths();
    for (const width of [0, -5, NaN, Infinity]) expect(measure("quota", width)).toBeUndefined();
    expect(measure("quota", 946)).toBe(0);
    expect(measure("quota", 946)).toBeUndefined();
    expect(measure("quota", 320)).toBeUndefined();
    expect(widths()).toEqual({ quota: 0, other: 946 });
    expect(measure("quota", 488)).toBeUndefined();
    expect(measure("other", 488)).toBe(946);
    expect(measure("other", 488)).toBeUndefined();
    expect(measure("other", 760)).toBeUndefined();
    expect(widths()).toEqual({ quota: 488, other: 946 });
    expect(measure("other", 700)).toBeUndefined();
    expect(measure("quota", 700)).toBe(488);
    expect(widths()).toEqual({ quota: 488, other: 700 });
  });

  it("never adopts the native rail or the pre-collapse width as a new preference", () => {
    const { measure, widths, expand } = windowWidths();
    expect(measure("quota", 946)).toBe(0);
    measure("quota", 320);
    measure("quota", 52);
    measure("compact", 52);
    expand();
    expect(measure("quota", 52)).toBeUndefined();
    expect(measure("quota", 946)).toBe(0);
    expect(widths()).toEqual({ quota: 0, other: 946 });
    measure("quota", 320);
    measure("quota", 510);
    measure("compact", 52);
    expand();
    expect(measure("quota", 510)).toBeUndefined();
    expect(measure("other", 510)).toBe(946);
    expect(widths().quota).toBe(510);
  });

  it("records the first drag after a resize clamped to the starting width", () => {
    const { measure, widths } = windowWidths();
    expect(measure("quota", 620)).toBe(0);
    expect(measure("quota", 620, "settled")).toBeUndefined();
    measure("quota", 648);
    expect(widths()).toEqual({ quota: 648, other: 620 });
  });

  it("accepts native promotion at the minimum and follows the rest of the drag", () => {
    const { measure, widths } = windowWidths();
    measure("quota", 946);
    measure("quota", 320);
    measure("quota", 405);
    measure("compact", 52);
    expect(measure("quota", 320)).toBeUndefined();
    expect(widths().quota).toBe(320);
    measure("quota", 417);
    expect(widths().quota).toBe(417);
  });

  it("does not learn the default navigation toggle as either tab's preferred width", () => {
    const { measure, widths } = windowWidths();
    measure("quota", 946);
    measure("quota", 320);
    measure("quota", 405);
    measure("quota", 645);
    expect(measure("other", 645)).toBe(946);
    measure("other", 946);
    measure("other", 706);
    expect(measure("quota", 706)).toBe(405);
    expect(widths()).toEqual({ quota: 405, other: 946 });
  });
});
