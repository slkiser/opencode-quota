import { describe, expect, it, vi } from "vite-plus/test";
import { createSettingsDraft } from "../src/client/settings-draft.js";
import { createHostSignalFactory } from "../src/lib/signal.js";
import { columnsOf, fallbackGraphemes, sliceColumns } from "../src/view/columns.js";
import { formatCount, formatTokens, formatUsd } from "../src/view/format.js";

describe("headless display", () => {
  const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
  const compact = new Intl.NumberFormat("en-US", {
    notation: "compact",
    minimumSignificantDigits: 3,
    maximumSignificantDigits: 3,
  });
  const count = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
  const values = [
    NaN,
    Infinity,
    -Infinity,
    -0,
    0,
    -0.2,
    -1.005,
    1.005,
    9.995,
    0.0049,
    0.005,
    999.5,
    9999,
    999499,
    999500,
    999500000000000,
    123450000000000000,
    Number.MIN_VALUE,
    Number.MAX_VALUE,
    Number.MAX_SAFE_INTEGER,
  ];
  for (let power = -8; power <= 24; power++) {
    for (const boundary of [1, 1.2345, 1.235, 9.9949, 9.995]) {
      const value = boundary * 10 ** power;
      values.push(value, -value);
    }
  }

  it("matches US dollars including decimal ties and the sub-cent marker", () => {
    for (const value of values) {
      const text = currency.format(value);
      expect(formatUsd(value), String(value)).toBe(value > 0 && text === "$0.00" ? "<$0.01" : text);
    }
  });

  it("matches compact three-digit tokens across each unit rollover", () => {
    for (const value of values) {
      const whole = Math.round(value);
      expect(formatTokens(value), String(value)).toBe(
        whole < 1000 ? String(whole) : compact.format(whole),
      );
    }
  });

  it("matches grouped whole counts", () => {
    for (const value of values)
      expect(formatCount(value), String(value)).toBe(count.format(Math.round(value)));
  });

  it("keeps combined characters intact without a segmenter", () => {
    const clusters = ["e\u0301", "日", "👩🏽‍💻", "🇫🇷", "🇺🇸", "1️⃣", "✈️"];
    const line = clusters.join("");
    expect(fallbackGraphemes(line).map((part) => part.segment)).toEqual(clusters);
    vi.stubGlobal("Intl", undefined);
    try {
      expect(columnsOf(line)).toBe(13);
      expect(sliceColumns(line, 6)).toBe("e\u0301日👩🏽‍💻");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps Hangul syllables and consecutive flag pairs intact without a segmenter", () => {
    const line = "각ᄀ가ᅡᆨᆨ가ᅡᆨ각ᆨᄀ가ᄀ각🇫🇷🇺🇸🇯";
    const expected = [...new Intl.Segmenter("en", { granularity: "grapheme" }).segment(line)].map(
      (part) => part.segment,
    );
    const width = columnsOf(line);
    const cuts = Array.from({ length: width + 1 }, (_, i) => sliceColumns(line, i));
    vi.stubGlobal("Intl", undefined);
    try {
      expect(columnsOf("각")).toBe(2);
      expect(sliceColumns("각", 2)).toBe("각");
      expect(fallbackGraphemes(line).map((part) => part.segment)).toEqual(expected);
      expect(columnsOf(line)).toBe(width);
      expect(cuts.map((_, i) => sliceColumns(line, i))).toEqual(cuts);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("retains an edit back to the old value while Save waits", async () => {
    let finish!: () => void;
    let saved = false;
    const draft = createSettingsDraft(
      createHostSignalFactory(() => {}),
      {
        async settings() {
          return { values: { "sidebar.show": saved }, providers: [], custom: [] };
        },
        async saveSettings() {
          await new Promise<void>((resolve) => {
            finish = resolve;
          });
          saved = true;
          return { ok: true, issues: [] };
        },
      },
      { defaults: { "sidebar.show": true }, recordKeys: new Set() },
    );
    await draft.load();
    draft.set("sidebar.show", true);
    const saving = draft.save();
    draft.set("sidebar.show", false);
    finish();
    await saving;
    expect(draft.value("sidebar.show")).toBe(false);
    expect(draft.changedKeys()).toEqual(["sidebar.show"]);
  });
});
