import type { UsageByType, UsageModelRow, UsageReport } from "../../src/core/usage.js";
export const byType = (input: number, cacheRead: number, cacheWrite: number, output: number) =>
  ({ input, cacheRead, cacheWrite, output }) satisfies UsageByType;

export function model(
  providerID: string,
  modelID: string,
  costUsd: number,
  tokensByType: UsageByType,
  days: Array<Omit<UsageModelRow["days"][number], "priced"> & { priced?: boolean }>,
  priced = true,
): UsageModelRow {
  const tokens =
    tokensByType.input + tokensByType.cacheRead + tokensByType.cacheWrite + tokensByType.output;
  return {
    providerID,
    modelID,
    priced,
    costUsd,
    costShare: 0,
    tokens,
    tokenShare: 0,
    unpricedTokens: priced ? 0 : tokens,
    costByType: priced ? byType(costUsd / 2, costUsd / 4, 0, costUsd / 4) : byType(0, 0, 0, 0),
    tokensByType,
    days: days.map((day) => ({ priced, ...day })),
  };
}

/** Anthropic: one model, $6, 1,000 tokens. OpenAI: a priced model ($2, 3,000 tokens) and an unpriced one (1,000). */
const MODELS = [
  model("anthropic", "opus", 6, byType(100, 800, 0, 100), [
    { date: "2026-10-25", costUsd: 2, tokens: 400 },
    { date: "2026-10-27", costUsd: 4, tokens: 600 },
  ]),
  model("openai", "sol", 2, byType(1_000, 500, 500, 1_000), [
    { date: "2026-10-26", costUsd: 2, tokens: 3_000 },
  ]),
  model(
    "openai",
    "free",
    0,
    byType(500, 0, 0, 500),
    [{ date: "2026-10-27", costUsd: 0, tokens: 1_000 }],
    false,
  ),
];

export const REPORT: UsageReport = {
  range: "7d",
  sinceMs: new Date(2026, 9, 25).getTime(),
  untilMs: new Date(2026, 9, 27, 12).getTime(),
  generatedAtMs: new Date(2026, 9, 27, 12).getTime(),
  totals: {
    costUsd: 8,
    sessions: 5,
    requests: 1_234,
    tokens: { processed: 5_000, cachedInput: 1_300, uncachedInput: 2_100, output: 1_600 },
    tokensByType: byType(1_600, 1_300, 500, 1_600),
    costByType: byType(4, 2, 0, 2),
    cacheSavingsUsd: 1.5,
    unpricedTokens: 1_000,
    unpricedShare: 0.2,
  },
  providers: [
    {
      providerID: "anthropic",
      sessions: 2,
      requests: 1_000,
      costUsd: 6,
      costShare: 0.75,
      tokens: 1_000,
      tokenShare: 0.2,
      unpricedTokens: 0,
    },
    {
      providerID: "openai",
      sessions: 4,
      requests: 234,
      costUsd: 2,
      costShare: 0.25,
      tokens: 4_000,
      tokenShare: 0.8,
      unpricedTokens: 1_000,
    },
  ],
  models: MODELS,
  days: ["2026-10-25", "2026-10-26", "2026-10-27"].map((date) => ({
    date,
    costUsd: 0,
    costShare: 0,
    tokens: 0,
    tokenShare: 0,
    unpricedTokens: 0,
  })),
  providerNames: { anthropic: "Anthropic", openai: "OpenAI" },
};
