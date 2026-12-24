import { describe, expect, it } from "vite-plus/test";

import { QUOTA_PROVIDER_REGISTRATION_SOURCE } from "../src/lib/provider-registration.js";
import { getProviders } from "../src/providers/registry.js";

const EXPECTED_PROVIDER_ORDER = [
  "anthropic",
  "copilot",
  "openai",
  "anthropic-api",
  "openrouter",
  "cursor",
  "commandcode",
  "alibaba-coding-plan",
  "alibaba-token-plan",
  "google-gemini-cli",
  "google-agy",
  "google-agy-acp",
  "google-ai-plan",
  "zai",
  "zhipu",
  "minimax-coding-plan",
  "minimax-china-coding-plan",
  "kimi-code-plan-global",
  "kimi-code-plan-cn",
  "deepseek",
  "xai",
  "xiaomi",
  "opencode-go",
  "opencode",
  "ollama-cloud",
  "quota-providers",
] as const;

describe("provider registry", () => {
  it("keeps every catalog provider exactly once in observable display order", () => {
    const first = getProviders();
    const second = getProviders();
    const ids = first.map((provider) => provider.id);

    expect(QUOTA_PROVIDER_REGISTRATION_SOURCE.map(({ id }) => id)).toEqual(EXPECTED_PROVIDER_ORDER);
    expect(ids).toEqual(EXPECTED_PROVIDER_ORDER);
    expect(second.map((provider) => provider.id)).toEqual(EXPECTED_PROVIDER_ORDER);
    expect(new Set(ids).size).toBe(ids.length);
    expect(second).not.toBe(first);
    expect(second).toHaveLength(first.length);
    first.forEach((provider, index) => {
      expect(second[index]).toBe(provider);
    });
  });
});
