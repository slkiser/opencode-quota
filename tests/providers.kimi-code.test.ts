import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { kimiCodePlanCnProvider, kimiCodePlanGlobalProvider } from "../src/providers/kimi-code.js";
import { NO_PROJECT_DIRECTORY } from "./helpers/opencode-folders.js";
import {
  fakeHttp,
  fetchRows,
  keyLogin,
  requestHeader,
  rowSummary,
  useProviderWorld,
} from "./helpers/provider-fetch.js";

const world = useProviderWorld();

/** The legacy weekly block, one 5-hour limit and the three usage ratios, as the API sends them. */
const USAGE_REPLY = {
  usage: { limit: "100", used: "45", remaining: "55", resetTime: "2026-10-16T15:36:21.718434Z" },
  limits: [
    {
      window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" },
      detail: { limit: "100", used: "22", remaining: "78", resetTime: "2026-10-10T16:36:21Z" },
    },
  ],
  usages: {
    limit_5h: { used_ratio: 0.22, reset_time: "2026-10-10T16:36:21Z" },
    limit_month_total: { used_ratio: 0.15, reset_time: "2026-11-01T00:00:00Z" },
    limit_month_code: { used_ratio: 0.05, reset_time: "2026-11-01T00:00:00Z" },
  },
};

/** A 5-hour limit, with `used` requests. */
function quotaReply(used: number) {
  return {
    limits: [
      {
        window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" },
        detail: { limit: 100, used },
      },
    ],
  };
}

const REGIONS = [
  {
    region: "global",
    provider: kimiCodePlanGlobalProvider,
    envVar: "KIMI_GLOBAL_API_KEY",
    integrationId: "kimi-code-plan-global",
    url: "https://api.kimi.ai/coding/v1/usages",
    name: "Kimi Code",
  },
  {
    region: "CN",
    provider: kimiCodePlanCnProvider,
    envVar: "KIMI_CN_API_KEY",
    integrationId: "kimi-code-plan-cn",
    url: "https://api.kimi.com/coding/v1/usages",
    name: "Kimi Code (CN)",
  },
] as const;

describe.each(REGIONS)("Kimi Code $region", ({ provider, envVar, integrationId, url, name }) => {
  const id = provider.id;

  it("asks its own endpoint with the env key and shows the 5h and monthly limits", async () => {
    process.env[envVar] = "env-key";
    const http = fakeHttp(() => USAGE_REPLY);

    const fetched = await fetchRows(provider);

    expect(http).toHaveBeenCalledOnce();
    const [requestUrl, init] = http.mock.calls[0] ?? [];
    expect(String(requestUrl)).toBe(url);
    expect(requestHeader(init, "Authorization")).toBe("Bearer env-key");
    expect(fetched.error).toBeUndefined();
    expect(rowSummary(fetched.rows)).toEqual([
      [`${id}.limit.5h`, null, "5h limit", "five_hour", 78, "2026-10-10T16:36:21.000Z"],
      [
        `${id}.limit.monthly_total`,
        null,
        "Monthly total limit",
        "month",
        85,
        "2026-11-01T00:00:00.000Z",
      ],
      [
        `${id}.limit.monthly_code`,
        null,
        "Monthly code limit",
        "month",
        95,
        "2026-11-01T00:00:00.000Z",
      ],
    ]);
  });

  it.each([
    {
      reply: () => new Response("Unauthorized", { status: 401 }),
      code: "login_expired",
      message: "Kimi API error 401: Unauthorized",
    },
    {
      reply: () => ({ message: "hello", code: 0 }),
      code: "bad_response",
      message: "Unexpected response structure (keys: message, code)",
    },
  ])("shows $code for: $message", async ({ reply, code, message }) => {
    process.env[envVar] = "env-key";
    fakeHttp(reply);

    const fetched = await fetchRows(provider);

    expect(fetched.rows).toEqual([]);
    expect(fetched.error?.code).toBe(code);
    expect(fetched.debug).toContainEqual({ key: "error", value: `${name}: ${message}` });
  });

  it("queries each stored key as its own account, a broken login first", async () => {
    world.storeLogins([
      keyLogin("work", integrationId, "work-key", { label: "Work", updated: 3 }),
      keyLogin("home", integrationId, "home-key", { label: "Home", updated: 2 }),
      keyLogin("broken", integrationId, "", { label: "Broken", updated: 1 }),
    ]);
    fakeHttp((_url, init) =>
      requestHeader(init, "Authorization") === "Bearer work-key"
        ? quotaReply(10)
        : new Response("Unauthorized", { status: 401 }),
    );

    const fetched = await fetchRows(provider);

    expect(rowSummary(fetched.rows)).toEqual([
      [`${id}.limit.5h`, "Work", "5h limit", "five_hour", 90, null],
    ]);
    expect(fetched.rowLogins).toEqual(["work"]);
    // The broken login comes first, so its error is the one shown.
    expect(fetched.error?.code).toBe("not_configured");
    expect(fetched.debug.filter((item) => item.key === "error")).toEqual([
      { key: "error", value: `[${name} Broken]: Kimi auth entry present but key is empty` },
      { key: "error", value: `[${name} Home]: Kimi API error 401: Unauthorized` },
    ]);
  });

  it("shows a stored login that is not a key as its one error, without a request", async () => {
    world.storeLogins([
      { id: "oauth", integrationId, active: null, updated: 1, value: { type: "oauth" } },
    ]);
    const http = fakeHttp(() => quotaReply(10));
    const ctx = {
      config: {},
      locationDirectory: NO_PROJECT_DIRECTORY,
      resolveRuntimeProviderIds: async () => new Set([id]),
    };

    await expect(provider.isAvailable(ctx as never)).resolves.toBe(true);
    const fetched = await fetchRows(provider);

    expect(http).not.toHaveBeenCalled();
    expect(fetched.rows).toEqual([]);
    expect(fetched.debug).toEqual(
      expect.arrayContaining([
        { key: "auth_state", value: "invalid" },
        { key: "error", value: `${name}: Unsupported Kimi auth type: "oauth"` },
      ]),
    );
  });

  it("asks the stored key, not the env key, when both are set", async () => {
    process.env[envVar] = "env-key";
    world.storeLogins([keyLogin("work", integrationId, "work-key", { label: "Work" })]);
    const http = fakeHttp(() => quotaReply(10));

    const fetched = await fetchRows(provider);

    expect(http).toHaveBeenCalledOnce();
    expect(requestHeader(http.mock.calls[0]?.[1], "Authorization")).toBe("Bearer work-key");
    expect(rowSummary(fetched.rows)).toEqual([
      [`${id}.limit.5h`, "Work", "5h limit", "five_hour", 90, null],
    ]);
    expect(fetched.rowLogins).toEqual(["work"]);
  });
});

describe("Kimi Code reply parsing", () => {
  beforeEach(() => {
    process.env.KIMI_GLOBAL_API_KEY = "env-key";
    vi.useFakeTimers({ now: Date.parse("2026-10-10T12:00:00Z"), toFake: ["Date"] });
  });

  it.each([
    ["5-hour limit", 300, "TIME_UNIT_MINUTE", "limit_5h"],
    ["Rate limit 5h", 5, "TIME_UNIT_HOUR", "limit_5h"],
    ["Burst quota", 18000, "TIME_UNIT_SECOND", "limit_5h"],
    ["Total quota", 30, "TIME_UNIT_DAY", "limit_month_total"],
    ["Code quota", 30, "TIME_UNIT_DAY", "limit_month_code"],
  ])("keeps only the named limit for %s", async (name, duration, timeUnit, key) => {
    const window = { duration, timeUnit };
    const limit = { name, key: key.includes("month") ? key : undefined, window };
    fakeHttp(() => ({
      limits: [{ ...limit, detail: { limit: 100, used: 22 } }],
      usages: { [key]: { used_ratio: 0.3 } },
    }));
    const fetched = await fetchRows(kimiCodePlanGlobalProvider);
    expect(fetched.rows.map((row) => [row.label, row.percentRemaining])).toEqual([[name, 78]]);
  });

  it("ignores Kimi's legacy weekly block while keeping the 5h and monthly limits", async () => {
    fakeHttp(() => ({
      usage: { limit: 100, remaining: 100, reset_in: 3600 },
      limits: [
        {
          window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" },
          detail: { limit: 100, used: 22 },
        },
      ],
      usages: {
        limit_month_total: { used_ratio: 0.15 },
        limit_month_code: { used_ratio: 0.05 },
      },
    }));

    const fetched = await fetchRows(kimiCodePlanGlobalProvider);

    expect(rowSummary(fetched.rows)).toEqual([
      ["kimi-code-plan-global.limit.5h", null, "5h limit", "five_hour", 78, null],
      ["kimi-code-plan-global.limit.monthly_total", null, "Monthly total limit", "month", 85, null],
      ["kimi-code-plan-global.limit.monthly_code", null, "Monthly code limit", "month", 95, null],
    ]);
  });

  it("does not treat a legacy weekly-only reply as a usable quota", async () => {
    fakeHttp(() => ({ usage: { limit: 100, remaining: 100, reset_in: 3600 } }));

    const fetched = await fetchRows(kimiCodePlanGlobalProvider);

    expect(fetched.rows).toEqual([]);
    expect(fetched.error).toMatchObject({ code: "bad_response" });
    expect(fetched.debug).toContainEqual({
      key: "error",
      value: "Kimi Code: Unexpected response structure (keys: usage)",
    });
  });

  it.each([
    ["invalid", undefined],
    [NaN, undefined],
    [-0.2, 100],
    [1.2, 0],
  ])("skips or clamps the usage ratio %s", async (used_ratio, remaining) => {
    fakeHttp(() => ({ usages: { limit_month_total: { used_ratio } } }));
    const fetched = await fetchRows(kimiCodePlanGlobalProvider);
    expect(fetched.rows.map((row) => row.percentRemaining)).toEqual(
      remaining === undefined ? [] : [remaining],
    );
  });

  it.each([
    {
      name: "used worked out from the limit and what remains",
      reply: {
        limits: [
          {
            window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" },
            detail: { limit: "100", remaining: "30" },
          },
        ],
      },
      rows: [["kimi-code-plan-global.limit.5h", null, "5h limit", "five_hour", 30, null]],
    },
    {
      name: "a reset given in seconds from now",
      reply: {
        limits: [
          {
            window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" },
            detail: { limit: 100, used: 50, reset_in: 3600 },
          },
        ],
      },
      rows: [
        [
          "kimi-code-plan-global.limit.5h",
          null,
          "5h limit",
          "five_hour",
          50,
          "2026-10-10T13:00:00.000Z",
        ],
      ],
    },
    {
      name: "a named limit wrapped in `data`",
      reply: { data: { limits: [{ name: "Daily limit", limit: 10, used: 10 }] } },
      rows: [["kimi-code-plan-global.limit.daily", null, "Daily limit", "day", 0, null]],
    },
    {
      name: "the monthly usage ratios wrapped in `data`",
      reply: {
        data: {
          usages: {
            limit_month_total: {
              used_ratio: 0.15,
              reset_time: "2026-11-01T00:00:00Z",
            },
            limit_month_code: { used_ratio: 0.05 },
          },
        },
      },
      rows: [
        [
          "kimi-code-plan-global.limit.monthly_total",
          null,
          "Monthly total limit",
          "month",
          85,
          "2026-11-01T00:00:00.000Z",
        ],
        ["kimi-code-plan-global.limit.monthly_code", null, "Monthly code limit", "month", 95, null],
      ],
    },
    {
      name: "a 5h usage ratio when the limits array is absent",
      reply: { usages: { limit_5h: { used_ratio: 0.3 } } },
      rows: [["kimi-code-plan-global.limit.5h", null, "5h limit", "five_hour", 70, null]],
    },
  ])("reads $name", async ({ reply, rows }) => {
    fakeHttp(() => reply);

    const fetched = await fetchRows(kimiCodePlanGlobalProvider);

    expect(fetched.error).toBeUndefined();
    expect(rowSummary(fetched.rows)).toEqual(rows);
  });
});

describe("Kimi Code regions", () => {
  it("reads a key stored under the legacy `kimi` id for CN only", async () => {
    world.storeLogins([keyLogin("legacy", "kimi", "legacy-key")]);
    fakeHttp(() => quotaReply(25));

    const global = await fetchRows(kimiCodePlanGlobalProvider);
    const cn = await fetchRows(kimiCodePlanCnProvider);

    expect(global.error).toEqual({ code: "not_configured" });
    expect(rowSummary(cn.rows)).toEqual([
      ["kimi-code-plan-cn.limit.5h", null, "5h limit", "five_hour", 75, null],
    ]);
    expect(cn.rowLogins).toEqual(["legacy"]);
  });

  it.each([
    { name: "the runtime has no Kimi provider", runtimeIds: [], env: true, available: false },
    { name: "an env key", runtimeIds: ["kimi-code-plan-global"], env: true, available: true },
    { name: "no key", runtimeIds: ["kimi-code-plan-global"], env: false, available: false },
  ])("is available with $name: $available", async ({ runtimeIds, env, available }) => {
    if (env) process.env.KIMI_GLOBAL_API_KEY = "env-key";
    const ctx = {
      config: {},
      locationDirectory: NO_PROJECT_DIRECTORY,
      resolveRuntimeProviderIds: async () => new Set(runtimeIds),
    };

    await expect(kimiCodePlanGlobalProvider.isAvailable(ctx as never)).resolves.toBe(available);
  });

  it("is available with a broken stored login, so its error can show", async () => {
    world.storeLogins([keyLogin("broken", "kimi-code-plan-cn", "")]);
    const ctx = {
      config: {},
      locationDirectory: NO_PROJECT_DIRECTORY,
      resolveRuntimeProviderIds: async () => new Set(["kimi-code-plan-cn"]),
    };

    await expect(kimiCodePlanCnProvider.isAvailable(ctx as never)).resolves.toBe(true);
  });

  it("shows one sign-in error for a login stored under an id OpenCode no longer has", async () => {
    // The cached models.dev catalog no longer names `kimi-for-coding` (it became
    // `kimi-code-plan-cn`), so OpenCode can neither use nor log out that login.
    world.storeLogins([keyLogin("stranded", "kimi-for-coding", "stranded-key")], {
      catalog: { "kimi-code-plan-cn": {} },
    });
    const http = fakeHttp(() => quotaReply(10));
    const ctx = {
      config: {},
      locationDirectory: NO_PROJECT_DIRECTORY,
      resolveRuntimeProviderIds: async () => new Set(["kimi-code-plan-cn"]),
    };

    await expect(kimiCodePlanCnProvider.isAvailable(ctx as never)).resolves.toBe(true);
    const fetched = await fetchRows(kimiCodePlanCnProvider);

    expect(http).not.toHaveBeenCalled();
    expect(fetched.rows).toEqual([]);
    expect(fetched.error?.code).toBe("login_expired");
    // One account, so one error, carrying the full note.
    expect(fetched.debug.filter((item) => item.key === "error")).toEqual([
      {
        key: "error",
        value: `Kimi Code (CN): This login is stored under an integration id OpenCode no longer has, so \`opencode auth logout\` cannot remove it. Log in again on the current id.`,
      },
    ]);
    expect(fetched.debug).toContainEqual({ key: "auth_logins_ignored", value: "kimi-for-coding" });
  });

  it("uses the env key when the only stored login is under an unregistered id", async () => {
    process.env.KIMI_CN_API_KEY = "env-cn-key";
    world.storeLogins([keyLogin("stranded", "kimi-for-coding", "stranded-key")], {
      catalog: { "kimi-code-plan-cn": {} },
    });
    const http = fakeHttp(() => quotaReply(20));

    const fetched = await fetchRows(kimiCodePlanCnProvider);

    expect(http).toHaveBeenCalledOnce();
    expect(requestHeader(http.mock.calls[0]?.[1], "Authorization")).toBe("Bearer env-cn-key");
    expect(fetched.error).toBeUndefined();
    expect(rowSummary(fetched.rows)).toEqual([
      ["kimi-code-plan-cn.limit.5h", null, "5h limit", "five_hour", 80, null],
    ]);
    expect(fetched.debug).toEqual(
      expect.arrayContaining([
        { key: "api_key_source", value: "env:KIMI_CN_API_KEY" },
        { key: "auth_logins_ignored", value: "kimi-for-coding" },
      ]),
    );
  });

  it.each([
    ["kimi-code-plan-global/k3", true, false],
    ["kimi-code-plan-cn/k3", false, true],
    ["kimi/k3", false, true],
    ["kimi-k2", false, false],
  ])("matches the model %s: global %s, CN %s", (model, global, cn) => {
    expect(kimiCodePlanGlobalProvider.matchesCurrentModel?.(model)).toBe(global);
    expect(kimiCodePlanCnProvider.matchesCurrentModel?.(model)).toBe(cn);
  });
});
