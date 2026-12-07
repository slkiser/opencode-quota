/**
 * OpenCode Free: whether the free models are usable right now, learned only from turns the user
 * already ran. There is no remaining-quota number for this tier, so this provider emits a status
 * row instead of a percentage — never an invented "100% left".
 */

import type { QuotaProvider } from "../lib/entries.js";
import {
  freeLaneStatus,
  isFreeModel,
  readFreeLane,
  type FreeLaneVerdict,
} from "../lib/free-lane.js";
import type { ProviderFetchResult, ProviderRow } from "./contract.js";

const FREE_ROW = {
  key: "availability",
  label: "Free models",
  type: "status",
  method: "local_estimation",
  authority: "locally_derived",
  prominence: "primary",
} as const;

function statusRow(text: string): ProviderRow {
  return { ...FREE_ROW, text };
}

function verdictWord(verdict: FreeLaneVerdict): string {
  switch (verdict) {
    case "available":
      return "Available";
    case "throttled":
      return "Rate limited";
    case "blocked":
      return "Blocked";
    case "unknown":
      return "Window ended";
  }
}

export const opencodeFreeProvider: QuotaProvider = {
  id: "opencode-free",

  // No account, no network: the verdict comes from events the server already received.
  cachePolicy: { kind: "account-neutral" },

  async isAvailable(): Promise<boolean> {
    return true;
  },

  matchesCurrentModel(model: string): boolean {
    return isFreeModel(model);
  },

  async fetch(): Promise<ProviderFetchResult> {
    const snapshot = readFreeLane();
    const rows: ProviderRow[] = [statusRow(freeLaneStatus(snapshot))];
    for (const observation of snapshot.observations.slice(0, 5)) {
      rows.push({
        ...FREE_ROW,
        key: `model.${observation.model}`,
        label: observation.model.split("/").pop() ?? observation.model,
        text: verdictWord(observation.verdict),
        prominence: "supplementary",
      });
    }
    return {
      attempted: true,
      accounts: [{ name: "OpenCode Free", rows, errors: [] }],
      debug: [
        { key: "free_lane_verdict", value: snapshot.verdict },
        { key: "free_lane_observations", value: String(snapshot.observations.length) },
      ],
    };
  },
};
