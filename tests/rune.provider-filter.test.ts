import { describe, expect, it } from "vite-plus/test";
import { filterProviderKeys } from "../src/rune/provider-filter.js";

describe("Rune provider filter", () => {
  const providers = [
    { id: "openai", label: "OpenAI" },
    { id: "google-agy-acp", label: "Google AGY (ACP)" },
    { id: "anthropic", label: "Anthropic" },
  ];
  const custom = [{ id: "sample", label: "Sample Gateway" }];

  it("keeps every provider in its original order when the query is blank", () => {
    expect(filterProviderKeys(providers, custom, " \n ")).toEqual({
      keys: ["provider.openai", "provider.google-agy-acp", "provider.anthropic", "custom.sample"],
      total: 4,
    });
  });

  it("matches provider names, ids and multiple words", () => {
    expect(filterProviderKeys(providers, custom, "google agy acp").keys).toEqual([
      "provider.google-agy-acp",
    ]);
    expect(filterProviderKeys(providers, custom, "google-agy-acp").keys).toEqual([
      "provider.google-agy-acp",
    ]);
    expect(filterProviderKeys(providers, custom, "sample").keys).toEqual(["custom.sample"]);
    expect(filterProviderKeys(providers, custom, "zzzz").keys).toEqual([]);
  });

  it("keeps a provider revealed by Settings search while the filter is active", () => {
    expect(filterProviderKeys(providers, custom, "openai", "provider.anthropic").keys).toEqual([
      "provider.openai",
      "provider.anthropic",
    ]);
    expect(filterProviderKeys(providers, custom, "zzzz", "custom.sample").keys).toEqual([
      "custom.sample",
    ]);
  });
});
