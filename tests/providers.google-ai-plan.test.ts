import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  bindCredentialSource,
  createIntegrationCredentialSource,
} from "../src/lib/opencode-auth.js";
import { googleAiPlanProvider } from "../src/providers/google-ai-plan.js";
import type { CredentialDatabaseRow } from "./helpers/credential-database.js";
import { createFakeIntegration } from "./helpers/fake-integration.js";
import {
  fakeHttp,
  fetchRows,
  requestHeader,
  rowSummary,
  useProviderWorld,
} from "./helpers/provider-fetch.js";
import { createProviderAvailabilityContext } from "./helpers/provider-test-harness.js";

const USAGE_URL = "https://generativelanguage.googleapis.com/v1alpha:getUsagePerUserQuota";
const NOW = Date.parse("2026-12-21T12:00:00.000Z");
const RESET_TIME = "2027-01-09T00:00:00.000Z";

const SAMPLE_USAGE = {
  remainingPercentage: 73.4,
  resetTime: "2027-01-09T00:00:00Z",
  modelUsages: [{ modelId: "gemini-4-neon", usedPercentage: 26.6 }],
};

/** A stored Google AI Plan OAuth login; `value` fields replace the OAuth defaults. */
function googleAiPlanLogin(id: string, value: Record<string, unknown>): CredentialDatabaseRow {
  return {
    id,
    integrationId: "google-ai-plan",
    active: null,
    updated: 1,
    value: { type: "oauth", ...value },
  };
}

function errorDebug(fetched: { debug: Array<{ key: string; value: string }> }): string[] {
  return fetched.debug.filter((item) => item.key === "error").map((item) => item.value);
}

describe("Google AI Plan provider", () => {
  const world = useProviderWorld();

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  });

  it.each([
    ["no login", []],
    ["only an API key login", [googleAiPlanLogin("a", { type: "api", key: "google-key" })]],
    [
      "an OAuth login without an access token",
      [googleAiPlanLogin("a", { refresh: "refresh-only" })],
    ],
  ])("is not configured with %s", async (_name, logins) => {
    world.storeLogins(logins);
    const http = fakeHttp(() => SAMPLE_USAGE);

    await expect(fetchRows(googleAiPlanProvider)).resolves.toEqual({
      rows: [],
      error: { code: "not_configured" },
      debug: [],
    });
    expect(http).not.toHaveBeenCalled();
  });

  it("reads the pooled monthly allowance with the stored login's Bearer token", async () => {
    world.storeLogins([googleAiPlanLogin("cred_1", { access: "token-1", expires: NOW + 60_000 })]);
    const http = fakeHttp(() => SAMPLE_USAGE);

    const fetched = await fetchRows(googleAiPlanProvider);

    expect(rowSummary(fetched.rows)).toEqual([
      ["google-ai-plan.monthly", null, "Monthly", "month", 73, RESET_TIME],
    ]);
    expect(fetched.error).toBeUndefined();
    expect(fetched.rowLogins).toEqual(["cred_1"]);
    expect(http.mock.calls.map(([url]) => url)).toEqual([USAGE_URL]);
    expect(requestHeader(http.mock.calls[0]?.[1], "Authorization")).toBe("Bearer token-1");
    expect(requestHeader(http.mock.calls[0]?.[1], "Accept")).toBe("application/json");
    expect(requestHeader(http.mock.calls[0]?.[1], "User-Agent")).toMatch(
      /^opencode\/\d+\.\d+\.\d+$/,
    );
  });

  it.each([
    ["0% remaining with no resetTime", { remainingPercentage: 0 }, 0, null],
    ["100% remaining", { remainingPercentage: 100, resetTime: RESET_TIME }, 100, RESET_TIME],
    ["an out-of-range percentage clamped to 100", { remainingPercentage: 120 }, 100, null],
    [
      "an invalid resetTime omitted",
      { remainingPercentage: 50, resetTime: "not-a-date" },
      50,
      null,
    ],
  ])("handles %s", async (_name, payload, percent, resetsAt) => {
    world.storeLogins([googleAiPlanLogin("cred_1", { access: "token-1" })]);
    fakeHttp(() => payload);

    const fetched = await fetchRows(googleAiPlanProvider);

    expect(rowSummary(fetched.rows)).toEqual([
      ["google-ai-plan.monthly", null, "Monthly", "month", percent, resetsAt],
    ]);
  });

  it.each([
    [
      "an expired token, without asking Google",
      { access: "token-1", expires: NOW - 1 },
      SAMPLE_USAGE,
      "login_expired",
      "Google AI Plan OAuth token expired; use Google AI Plan in OpenCode to refresh it or reconnect Google AI Plan",
    ],
    [
      "an HTTP error, with the token redacted",
      { access: "token-1" },
      new Response("denied for token-1", { status: 403 }),
      "provider_error",
      "Google AI Plan API error 403: denied for [redacted]",
    ],
    ["an empty response body", { access: "token-1" }, {}, "no_data", "No quota data"],
    [
      "a non-object response",
      { access: "token-1" },
      ["unexpected"],
      "bad_response",
      "Google AI Plan quota response returned an unexpected response shape",
    ],
    [
      "a remaining percentage that is not a number",
      { access: "token-1" },
      { remainingPercentage: "75" },
      "bad_response",
      "Google AI Plan quota response returned an invalid remaining percentage",
    ],
  ])("reports %s", async (_name, login, reply, code, message) => {
    world.storeLogins([googleAiPlanLogin("cred_1", login)]);
    const http = fakeHttp(() => reply);

    const fetched = await fetchRows(googleAiPlanProvider);

    expect(fetched.rows).toEqual([]);
    expect(fetched.error?.code).toBe(code);
    expect(errorDebug(fetched)).toEqual([`[Google AI Plan]: ${message}`]);
    expect(http).toHaveBeenCalledTimes(code === "login_expired" ? 0 : 1);
  });

  it("shows each login's row, and a login OpenCode could not return as its error", async () => {
    const integration = createFakeIntegration([
      {
        integrationId: "google-ai-plan",
        id: "cred_personal",
        label: "personal",
        registered: true,
        method: "oauth",
        value: { type: "oauth", access: "token-1" },
      },
      {
        integrationId: "google-ai-plan",
        id: "cred_old",
        label: "default",
        registered: true,
        method: "oauth",
        value: { type: "oauth", access: "token-2" },
        resolveError: "HTTP 401",
      },
    ]);
    const unbind = bindCredentialSource(createIntegrationCredentialSource(integration as never));
    const http = fakeHttp(() => SAMPLE_USAGE);

    try {
      const fetched = await fetchRows(googleAiPlanProvider);

      expect(rowSummary(fetched.rows)).toEqual([
        ["google-ai-plan.monthly", "personal", "Monthly", "month", 73, RESET_TIME],
      ]);
      expect(fetched.rowLogins).toEqual(["cred_personal"]);
      expect(fetched.error?.code).toBe("login_expired");
      expect(errorDebug(fetched)).toEqual([
        "[Google AI Plan]: Google AI Plan sign-in could not be refreshed: refresh_failed: HTTP 401. Run `opencode auth login google-ai-plan`.",
      ]);
      expect(http.mock.calls.map(([, init]) => requestHeader(init, "Authorization"))).toEqual([
        "Bearer token-1",
      ]);
    } finally {
      unbind();
    }
  });

  it.each([
    ["an OAuth login", [googleAiPlanLogin("a", { access: "token-1" })], true],
    ["only an API key login", [googleAiPlanLogin("a", { type: "api", key: "google-key" })], false],
    ["no login", [], false],
  ])("is available with %s", async (_name, logins, expected) => {
    world.storeLogins(logins);
    const ctx = createProviderAvailabilityContext({ providerIds: ["google-ai-plan"] });

    await expect(googleAiPlanProvider.isAvailable(ctx)).resolves.toBe(expected);
  });

  it.each([
    ["gemini-4-neon", "google-ai-plan", true],
    ["gemini-4-neon", "google", false],
    ["google-ai-plan/gemini-4-neon", undefined, true],
    ["google-agy-acp/gemini-4-neon", undefined, false],
  ])("matches model %s with current provider %s: %s", (model, currentProviderID, expected) => {
    expect(
      googleAiPlanProvider.matchesCurrentModel?.(model, {
        enabledProviders: "auto",
        currentProviderID,
      }),
    ).toBe(expected);
  });
});
