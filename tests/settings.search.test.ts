import { describe, expect, it } from "vite-plus/test";
import { fuzzyScore, searchSettings } from "../src/settings/search.js";

describe("Settings search", () => {
  const items = [
    {
      id: "cli",
      title: "Codex CLI quota",
      section: "Providers",
      keywords: ["OpenAI", "Local"],
      key: "providers.openai.codexCliSource",
    },
    { id: "time", title: "Runs out in …", section: "Sidebar", description: "Time until empty" },
    { id: "prices", title: "Connected provider prices", section: "Providers" },
  ];
  const ids = (query: string) => searchSettings(items, query).map((item) => item.id);

  it("keeps blank results and tied scores in input order without changing the input", () => {
    expect(ids("  \n ")).toEqual(["cli", "time", "prices"]);
    expect(ids("providers")).toEqual(["cli", "prices"]);
    expect(searchSettings(items, "")).not.toBe(items);
  });

  it("orders exact, prefix, word, substring and subsequence matches", () => {
    const titles = ["a big cat", "bobcat", "catfish", "cat", "copy at"];
    const rows = titles.map((title) => ({ title, id: title }));
    expect(searchSettings(rows, "cat").map((item) => item.title)).toEqual([
      "cat",
      "catfish",
      "a big cat",
      "bobcat",
      "copy at",
    ]);
  });

  it.each([" ", ".", "-", "_", "/"])("rewards word starts after %s", (separator) => {
    expect(fuzzyScore("cli", "a" + separator + "cli")).toBeGreaterThan(fuzzyScore("cli", "acli")!);
  });

  it("rewards initial letters and consecutive letters in a subsequence", () => {
    expect(fuzzyScore("ccq", "Codex CLI quota")).toBeGreaterThan(fuzzyScore("ccq", "acacq")!);
    expect(fuzzyScore("ccq", "accaq")).toBeGreaterThan(fuzzyScore("ccq", "acacaq")!);
    expect(ids("ccq")).toEqual(["cli"]);
    expect(ids("runsout")).toEqual(["time"]);
    expect(ids("cpr")).toEqual(["prices"]);
  });

  it("requires all terms across titles, section, description, choices and paths", () => {
    expect(ids(" OpenAI  quota\tlocal ")).toEqual(["cli"]);
    expect(ids("providers.openai.codexCliSource")).toEqual(["cli"]);
    expect(ids("sidebar empty")).toEqual(["time"]);
    expect(ids("openai empty openai")).toEqual([]);
    expect(ids("qqzz")).toEqual([]);
    expect(fuzzyScore("xyz", "zyx")).toBeNull();
  });

  it("adds each token's best score and ignores accents and case", () => {
    const rows = [
      { id: "one", title: "Café", description: "a menu", keywords: ["cafe", "CAFÉ"] },
      { id: "two", title: "Cafe", description: "Menu" },
    ];
    expect(searchSettings(rows, "cAfÉ MENU")).toEqual([rows[1], rows[0]]);
    expect(fuzzyScore("cafe", "CAFÉ")).toBe(fuzzyScore("cafe", "cafe"));
  });
});
