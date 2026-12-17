/**
 * Z.ai and Zhipu through their public `fetch`: a key in the environment or stored logins, and
 * fake HTTP replies.
 */

import { describe, expect, it } from "vite-plus/test";

import { describeError } from "../src/core/errors.js";
import { zaiProvider, zhipuProvider } from "../src/providers/glm-coding-plan.js";
import {
  fakeHttp,
  fetchRows,
  keyLogin,
  requestHeader,
  rowSummary,
  useProviderWorld,
} from "./helpers/provider-fetch.js";
import { createProviderAvailabilityContext } from "./helpers/provider-test-harness.js";

const FIVE_HOUR_RESET = "2026-01-01T03:00:00.000Z";
const WEEKLY_RESET = "2026-01-05T00:00:00.000Z";

const VENDORS = [
  {
    id: "zai",
    label: "Z.ai",
    provider: zaiProvider,
    keyEnv: "ZAI_API_KEY",
    integrationId: "zai-coding-plan",
    url: "https://api.z.ai/api/monitor/usage/quota/limit",
    matchingModels: ["zai/glm-4.5", "glm/glm-4.5", "anthropic/glm-4"],
    nonMatchingModels: ["openai/gpt-5"],
  },
  {
    id: "zhipu",
    label: "Zhipu",
    provider: zhipuProvider,
    keyEnv: "ZHIPU_API_KEY",
    integrationId: "zhipu-coding-plan",
    url: "https://bigmodel.cn/api/monitor/usage/quota/limit",
    matchingModels: ["zhipu/glm-4.5", "zhipu-coding-plan/glm-4.5", "glm-coding-plan/glm-4.5"],
    nonMatchingModels: ["zai/glm-4.5", "glm/glm-4.5", "openai/gpt-5"],
  },
] as const;

function limitsReply(limits: unknown) {
  return { code: 0, msg: "ok", success: true, data: { level: "pro", limits } };
}

function credit(fields: Record<string, number>) {
  return { type: "CREDIT_LIMIT", unit: 3, ...fields };
}

const world = useProviderWorld();

describe.each(VENDORS)("$label coding plan", (vendor) => {
  async function fetchWithKey(reply: unknown) {
    process.env[vendor.keyEnv] = "secret-key";
    const http = fakeHttp(() => reply);
    return { http, fetched: await fetchRows(vendor.provider) };
  }

  function errorLines(debug: Array<{ key: string; value: string }>) {
    return debug.filter((item) => item.key === "error").map((item) => item.value);
  }

  it("reads the 5h, weekly and MCP windows: a later one wins, daily limits are left out", async () => {
    const { http, fetched } = await fetchWithKey(
      limitsReply([
        { type: "TOKENS_LIMIT", unit: 4, percentage: 10, nextResetTime: Date.parse(WEEKLY_RESET) },
        { type: "TOKENS_LIMIT", unit: 3, percentage: 120 },
        { type: "TOKENS_LIMIT", unit: 6, percentage: 70, nextResetTime: Date.parse(WEEKLY_RESET) },
        { type: "TIME_LIMIT", unit: 9, percentage: 10, nextResetTime: -1 },
        {
          type: "TOKENS_LIMIT",
          unit: 3,
          percentage: 20,
          nextResetTime: Date.parse(FIVE_HOUR_RESET) + 0.4,
        },
      ]),
    );

    expect(rowSummary(fetched.rows)).toEqual([
      [`${vendor.id}.five_hour`, null, "5h", "five_hour", 80, FIVE_HOUR_RESET],
      [`${vendor.id}.weekly`, null, "Weekly", "week", 30, WEEKLY_RESET],
      [`${vendor.id}.mcp`, null, "MCP", "mcp", 90, null],
    ]);
    expect(fetched.error).toBeUndefined();
    expect(http.mock.calls.map(([url]) => String(url))).toEqual([vendor.url]);
    const [, init] = http.mock.calls[0] ?? [];
    expect(requestHeader(init, "Authorization")).toBe("secret-key");
    expect(requestHeader(init, "User-Agent")).toBe("OpenCode-Quota-Toast/1.0");
  });

  it.each([
    ["exact credit values", credit({ usage: 12_000, currentValue: 569, percentage: 4 }), 95],
    ["no current value", credit({ usage: 12_000, percentage: 4 }), 96],
    ["zero usage", credit({ usage: 0, currentValue: 569, percentage: 11 }), 89],
    ["credit use above the limit", credit({ usage: 100, currentValue: 150, percentage: 25 }), 0],
    [
      "a token limit",
      { ...credit({ usage: 12_000, currentValue: 569, percentage: 4 }), type: "TOKENS_LIMIT" },
      96,
    ],
  ])("gives the 5h percent of %s", async (_name, limit, expected) => {
    const { fetched } = await fetchWithKey(limitsReply([limit]));

    expect(fetched.rows.map((row) => row.percentRemaining)).toEqual([expected]);
  });

  const CUSTOMER_INFO_URL = new URL("/api/biz/customer/getCustomerInfo", vendor.url).href;
  const TEAM_URL = `${vendor.url}?type=2`;
  /** The personal path's answer to a Team Plan key. */
  const NO_CODING_PLAN = { code: 500, msg: "当前用户不存在coding plan", success: false };
  /** The error the personal path shows for that answer; Zhipu's reply carries no message. */
  const NO_CODING_PLAN_ERROR = vendor.id === "zai" ? NO_CODING_PLAN.msg : "Invalid quota data";
  const TEAM_PROJECT = { projectId: "proj-team", organizationId: "org-team", projectType: 2 };

  /** The customer endpoint's reply for an account with a personal project and the given ones. */
  function customerInfo(...projects: unknown[]) {
    return {
      code: 200,
      success: true,
      data: {
        organizations: [
          {
            organizationId: "org-personal",
            projects: [{ projectId: "proj-personal", projectType: 1 }],
          },
          { organizationId: "org-team", projects },
        ],
      },
    };
  }

  /** The personal path says there is no coding plan; the other endpoints answer as given. */
  function teamHttp(customer: unknown, team: unknown) {
    return fakeHttp((url) =>
      url === CUSTOMER_INFO_URL ? customer : url === TEAM_URL ? team : NO_CODING_PLAN,
    );
  }

  it("reads a Team Plan seat when the personal path says there is no coding plan", async () => {
    process.env[vendor.keyEnv] = "secret-key";
    const http = teamHttp(
      customerInfo(TEAM_PROJECT),
      limitsReply([
        credit({
          usage: 10_000,
          currentValue: 600,
          percentage: 6,
          nextResetTime: Date.parse(FIVE_HOUR_RESET),
        }),
        credit({
          unit: 6,
          usage: 20_000,
          currentValue: 200,
          percentage: 1,
          nextResetTime: Date.parse(WEEKLY_RESET),
        }),
      ]),
    );

    const fetched = await fetchRows(vendor.provider);

    expect(rowSummary(fetched.rows)).toEqual([
      [`${vendor.id}.five_hour`, null, "5h", "five_hour", 94, FIVE_HOUR_RESET],
      [`${vendor.id}.weekly`, null, "Weekly", "week", 99, WEEKLY_RESET],
    ]);
    expect(fetched.error).toBeUndefined();
    expect(http.mock.calls.map(([url]) => String(url))).toEqual([
      vendor.url,
      CUSTOMER_INFO_URL,
      TEAM_URL,
    ]);
    const [, customerInit] = http.mock.calls[1] ?? [];
    const [, teamInit] = http.mock.calls[2] ?? [];
    expect(requestHeader(customerInit, "bigmodel-project")).toBeNull();
    expect(requestHeader(teamInit, "Authorization")).toBe("secret-key");
    expect(requestHeader(teamInit, "bigmodel-organization")).toBe("org-team");
    expect(requestHeader(teamInit, "bigmodel-project")).toBe("proj-team");
  });

  it.each<[string, unknown]>([
    ["a key that names no team project", customerInfo()],
    ["a customer reply without organizations", { code: 200, success: true, data: {} }],
    ["a customer endpoint that refuses the key", new Response("denied", { status: 403 })],
  ])("keeps the personal path's own error with %s", async (_name, customer) => {
    process.env[vendor.keyEnv] = "secret-key";
    const http = teamHttp(customer, limitsReply([credit({ percentage: 10 })]));

    const fetched = await fetchRows(vendor.provider);

    expect(fetched.rows).toEqual([]);
    expect(errorLines(fetched.debug)).toEqual([`${vendor.label}: ${NO_CODING_PLAN_ERROR}`]);
    expect(http.mock.calls.map(([url]) => String(url))).toEqual([vendor.url, CUSTOMER_INFO_URL]);
  });

  it.each<[string, unknown, string, string]>([
    [
      "HTTP error",
      new Response("down", { status: 500 }),
      "provider_error",
      "Team plan API error 500: down",
    ],
    [
      "empty limits",
      { code: 200, success: true, data: { limits: [] } },
      "no_data",
      "Team plan returned no limits",
    ],
  ])("shows a Team Plan seat's %s as its error", async (_name, team, code, error) => {
    process.env[vendor.keyEnv] = "secret-key";
    teamHttp(customerInfo(TEAM_PROJECT), team);

    const fetched = await fetchRows(vendor.provider);

    expect(fetched.rows).toEqual([]);
    expect(fetched.error).toMatchObject({ code });
    expect(errorLines(fetched.debug)).toEqual([`${vendor.label}: ${vendor.label} ${error}`]);
  });

  it.each<[string, unknown, string]>([
    ["null JSON", null, "Invalid quota data"],
    ["a null limit item", limitsReply([null]), "Cannot read properties of null"],
    [
      "a credit limit whose percentage is no number",
      limitsReply([
        { ...credit({ usage: 100, currentValue: 10 }), percentage: { toString: null } },
      ]),
      "Cannot convert object to primitive value",
    ],
  ])(
    "turns a Team Plan seat's %s into a per-account error without throwing",
    async (_name, team, messagePart) => {
      process.env[vendor.keyEnv] = "secret-key";
      teamHttp(customerInfo(TEAM_PROJECT), team);

      const fetched = await fetchRows(vendor.provider);

      expect(fetched.rows).toEqual([]);
      expect(fetched.error).toBeDefined();
      expect(errorLines(fetched.debug)[0]).toContain(messagePart);
    },
  );

  it("skips Team projects with missing or invalid IDs and falls back to the next valid seat", async () => {
    process.env[vendor.keyEnv] = "secret-key";
    const http = teamHttp(
      {
        code: 200,
        success: true,
        data: {
          organizations: [
            {
              organizationId: "org-bad",
              projects: [
                { projectType: 2 },
                { projectType: 2, projectId: "   ", organizationId: "org-bad" },
                { projectType: 2, projectId: "proj\r\nX-Injected: 1", organizationId: "org-bad" },
                { projectType: 2, projectId: "proj-ok", organizationId: "org-中文" },
                { projectType: 2, projectId: "proj-obj", organizationId: { nested: 1 } },
              ],
            },
            {
              // Missing organizationId on both organization and project -> skipped
              projects: [{ projectType: 2, projectId: "proj-orphan" }],
            },
            {
              organizationId: 4201,
              // Omit project.organizationId so it inherits organization.organizationId
              projects: [{ projectType: 2, projectId: "  proj-inherited  " }],
            },
          ],
        },
      },
      limitsReply([credit({ percentage: 25 })]),
    );

    const fetched = await fetchRows(vendor.provider);

    expect(rowSummary(fetched.rows)).toEqual([
      [`${vendor.id}.five_hour`, null, "5h", "five_hour", 75, null],
    ]);
    expect(fetched.error).toBeUndefined();
    const [, teamInit] = http.mock.calls[2] ?? [];
    expect(requestHeader(teamInit, "bigmodel-organization")).toBe("4201");
    expect(requestHeader(teamInit, "bigmodel-project")).toBe("proj-inherited");
  });

  it("keeps the personal error when every Team project has invalid IDs", async () => {
    process.env[vendor.keyEnv] = "secret-key";
    const http = teamHttp(
      customerInfo(
        { projectType: 2, projectId: "" },
        { projectType: 2, projectId: "proj\nbad", organizationId: "org-team" },
        { projectType: 2, projectId: "proj-ok", organizationId: "org\rbad" },
      ),
      limitsReply([credit({ percentage: 10 })]),
    );

    const fetched = await fetchRows(vendor.provider);

    expect(fetched.rows).toEqual([]);
    expect(errorLines(fetched.debug)).toEqual([`${vendor.label}: ${NO_CODING_PLAN_ERROR}`]);
    expect(http.mock.calls.map(([url]) => String(url))).toEqual([vendor.url, CUSTOMER_INFO_URL]);
  });

  it("redacts echoed organizationId, projectId, and apiKey from Team Plan HTTP errors", async () => {
    process.env[vendor.keyEnv] = "secret-team-key";
    teamHttp(
      customerInfo({
        projectId: "proj-team-secret",
        organizationId: "org-team-secret",
        projectType: 2,
      }),
      new Response("denied for org-team-secret / proj-team-secret / secret-team-key", {
        status: 403,
      }),
    );

    const fetched = await fetchRows(vendor.provider);
    const surfaced = [fetched.error?.detail ?? "", ...fetched.debug.map((d) => d.value)].join("\n");

    expect(fetched.rows).toEqual([]);
    expect(surfaced).not.toContain("org-team-secret");
    expect(surfaced).not.toContain("proj-team-secret");
    expect(surfaced).not.toContain("secret-team-key");
    expect(surfaced).toContain("[redacted]");
  });

  it("does not call getCustomerInfo for unrelated Chinese 'not found' errors", async () => {
    process.env[vendor.keyEnv] = "secret-key";
    const http = fakeHttp((url) =>
      url === CUSTOMER_INFO_URL
        ? customerInfo(TEAM_PROJECT)
        : { code: 401, msg: "令牌不存在", success: false },
    );

    const fetched = await fetchRows(vendor.provider);

    expect(fetched.rows).toEqual([]);
    expect(http.mock.calls.map(([url]) => String(url))).toEqual([vendor.url]);
  });

  it("reads a Team Plan seat when the personal path replies with English 'no coding plan'", async () => {
    process.env[vendor.keyEnv] = "secret-key";
    const http = fakeHttp((url) =>
      url === CUSTOMER_INFO_URL
        ? customerInfo(TEAM_PROJECT)
        : url === TEAM_URL
          ? limitsReply([credit({ percentage: 15 })])
          : { code: 500, msg: "current user has no coding plan", success: false },
    );

    const fetched = await fetchRows(vendor.provider);

    expect(rowSummary(fetched.rows)).toEqual([
      [`${vendor.id}.five_hour`, null, "5h", "five_hour", 85, null],
    ]);
    expect(fetched.error).toBeUndefined();
    expect(http.mock.calls.map(([url]) => String(url))).toEqual([
      vendor.url,
      CUSTOMER_INFO_URL,
      TEAM_URL,
    ]);
  });

  it("reads mixed personal and Team stored keys cleanly", async () => {
    world.storeLogins([
      keyLogin("personal", vendor.integrationId, "personal-key", {
        label: "Personal",
        active: 1,
        updated: 2,
      }),
      keyLogin("team", vendor.integrationId, "team-key", { label: "Team", updated: 1 }),
    ]);
    const http = fakeHttp((url, init) => {
      const auth = requestHeader(init, "Authorization");
      if (auth === "personal-key") return limitsReply([credit({ percentage: 20 })]);
      if (url === CUSTOMER_INFO_URL) return customerInfo(TEAM_PROJECT);
      if (url === TEAM_URL) return limitsReply([credit({ unit: 6, percentage: 40 })]);
      return NO_CODING_PLAN;
    });

    const fetched = await fetchRows(vendor.provider);

    expect(rowSummary(fetched.rows)).toEqual([
      [`${vendor.id}.five_hour`, "Personal", "5h", "five_hour", 80, null],
      [`${vendor.id}.weekly`, "Team", "Weekly", "week", 60, null],
    ]);
    expect(fetched.error).toBeUndefined();
    expect(errorLines(fetched.debug)).toEqual([]);
    const customerCallers = http.mock.calls
      .filter(([url]) => String(url) === CUSTOMER_INFO_URL)
      .map(([, init]) => requestHeader(init, "Authorization"));
    expect(customerCallers).toEqual(["team-key"]);
  });

  it.each([
    [
      "an HTTP error",
      new Response('\u001b[31m{"msg":"down"}', { status: 500 }),
      `${vendor.label} API error 500: {"msg":"down"}`,
    ],
    ["limits that are not a list", limitsReply({}), "Invalid quota data"],
    [
      "a credit limit whose percentage is no number",
      limitsReply([
        { ...credit({ usage: 100, currentValue: 10 }), percentage: { toString: null } },
      ]),
      "Cannot convert object to primitive value",
    ],
  ])("with %s shows no rows and its error", async (_name, reply, error) => {
    const { fetched } = await fetchWithKey(reply);

    expect(fetched.rows).toEqual([]);
    expect(errorLines(fetched.debug)).toEqual([`${vendor.label}: ${error}`]);
  });

  it("without a key is not configured and sends nothing", async () => {
    const http = fakeHttp(() => {
      throw new Error("no request expected");
    });

    const fetched = await fetchRows(vendor.provider);

    expect(fetched).toMatchObject({ rows: [], error: { code: "not_configured" } });
    expect(http).not.toHaveBeenCalled();
  });

  it("queries each stored key and shows a key it cannot use as an error", async () => {
    world.storeLogins([
      keyLogin("work", vendor.integrationId, " ", { label: "Work", active: 1, updated: 2 }),
      keyLogin("home", vendor.integrationId, "home-key", { label: "Home", updated: 1 }),
    ]);
    const http = fakeHttp(() => limitsReply([{ type: "TOKENS_LIMIT", unit: 6, percentage: 70 }]));

    const fetched = await fetchRows(vendor.provider);

    expect(rowSummary(fetched.rows)).toEqual([
      [`${vendor.id}.weekly`, "Home", "Weekly", "week", 30, null],
    ]);
    expect(errorLines(fetched.debug)).toEqual([
      `[${vendor.label} Work] (active): ${vendor.label} auth entry present but key is empty`,
    ]);
    expect(http.mock.calls.map(([, init]) => requestHeader(init, "Authorization"))).toEqual([
      "home-key",
    ]);
  });

  it.each<[string, readonly string[], "env" | "broken" | null, boolean]>([
    ["with a key", [vendor.id], "env", true],
    // A key it cannot use stays available so fetch can show its error.
    ["with a stored key it cannot use", [vendor.id], "broken", true],
    ["without a key", [vendor.id], null, false],
    ["for another OpenCode provider", ["openai"], "env", false],
  ])("%s is available: %s", async (_name, providerIds, key, expected) => {
    if (key === "env") process.env[vendor.keyEnv] = "secret-key";
    if (key === "broken") world.storeLogins([keyLogin("broken", vendor.integrationId, " ")]);

    await expect(
      vendor.provider.isAvailable(createProviderAvailabilityContext({ providerIds })),
    ).resolves.toBe(expected);
  });

  it("matches its own models", () => {
    for (const model of vendor.matchingModels) {
      expect(vendor.provider.matchesCurrentModel?.(model), model).toBe(true);
    }
    for (const model of vendor.nonMatchingModels) {
      expect(vendor.provider.matchesCurrentModel?.(model), model).toBe(false);
    }
  });
});

describe("GLM reply envelopes", () => {
  it.each([
    [401, "凭证无效", "login_expired", "Sign in again"],
    [429, "请求过于频繁", "rate_limited", "Rate limited"],
  ] as const)(
    "renders Z.ai envelope code %i independently of its message",
    async (status, msg, code, words) => {
      process.env.ZAI_API_KEY = "secret-key";
      fakeHttp(() => ({ success: false, code: status, msg }));
      const { error } = await fetchRows(zaiProvider);
      expect(error).toMatchObject({ code, status, detail: msg });
      expect(error && describeError(error, "Z.ai", Date.now())).toBe(words);
    },
  );

  it.each([
    [401, "凭证无效", "login_expired", "Sign in again"],
    [429, "请求过于频繁", "rate_limited", "Rate limited"],
    [500, "团队配额服务异常", "provider_error", "Provider error 500"],
  ] as const)(
    "renders Z.ai Team Plan envelope code %i independently of its message",
    async (status, msg, code, words) => {
      process.env.ZAI_API_KEY = "secret-key";
      const zaiUrl = "https://api.z.ai/api/monitor/usage/quota/limit";
      const customerUrl = "https://api.z.ai/api/biz/customer/getCustomerInfo";
      fakeHttp((url) =>
        url === customerUrl
          ? {
              code: 200,
              success: true,
              data: {
                organizations: [
                  {
                    organizationId: "org-team",
                    projects: [{ projectId: "proj-team", projectType: 2 }],
                  },
                ],
              },
            }
          : url === `${zaiUrl}?type=2`
            ? { success: false, code: status, msg }
            : { code: 500, msg: "当前用户不存在coding plan", success: false },
      );

      const { rows, error } = await fetchRows(zaiProvider);
      expect(rows).toEqual([]);
      expect(error).toMatchObject({ code, status, detail: msg });
      expect(error && describeError(error, "Z.ai", Date.now())).toBe(words);
    },
  );

  it("redacts echoed organizationId, projectId, and apiKey in Z.ai Team Plan 200 error envelopes", async () => {
    process.env.ZAI_API_KEY = "secret-team-key";
    const zaiUrl = "https://api.z.ai/api/monitor/usage/quota/limit";
    const customerUrl = "https://api.z.ai/api/biz/customer/getCustomerInfo";
    fakeHttp((url) =>
      url === customerUrl
        ? {
            code: 200,
            success: true,
            data: {
              organizations: [
                {
                  organizationId: "org-team-secret",
                  projects: [{ projectId: "proj-team-secret", projectType: 2 }],
                },
              ],
            },
          }
        : url === `${zaiUrl}?type=2`
          ? {
              success: false,
              code: 403,
              msg: "forbidden org-team-secret / proj-team-secret / secret-team-key",
            }
          : { code: 500, msg: "当前用户不存在coding plan", success: false },
    );

    const fetched = await fetchRows(zaiProvider);
    const surfaced = [fetched.error?.detail ?? "", ...fetched.debug.map((d) => d.value)].join("\n");

    expect(fetched.rows).toEqual([]);
    expect(fetched.error).toMatchObject({ code: "provider_error", status: 403 });
    expect(surfaced).not.toContain("org-team-secret");
    expect(surfaced).not.toContain("proj-team-secret");
    expect(surfaced).not.toContain("secret-team-key");
    expect(surfaced).toContain("[redacted]");
  });

  it.each([
    [
      { code: 500, msg: "\u001b[31mcurrent user has no coding plan", success: false },
      "current user has no coding plan",
    ],
    [{ code: 401 }, "Z.ai API error 401"],
    [{ success: false }, "Z.ai API error"],
  ])("Z.ai shows the error a 200 reply %j reports", async (reply, error) => {
    process.env.ZAI_API_KEY = "secret-key";
    fakeHttp(() => reply);

    const fetched = await fetchRows(zaiProvider);

    expect(fetched.rows).toEqual([]);
    expect(fetched.debug).toContainEqual({ key: "error", value: `Z.ai: ${error}` });
  });

  it("allows Z.ai top-level limits but keeps Zhipu to data.limits", async () => {
    process.env.ZAI_API_KEY = "secret-key";
    process.env.ZHIPU_API_KEY = "secret-key";
    fakeHttp(() => ({
      code: 0,
      success: true,
      limits: [{ type: "TOKENS_LIMIT", unit: 6, percentage: 25 }],
    }));

    const zai = await fetchRows(zaiProvider);
    const zhipu = await fetchRows(zhipuProvider);

    expect(rowSummary(zai.rows)).toEqual([["zai.weekly", null, "Weekly", "week", 75, null]]);
    expect(zhipu.rows).toEqual([]);
    expect(zhipu.debug).toContainEqual({ key: "error", value: "Zhipu: Invalid quota data" });
  });
});
