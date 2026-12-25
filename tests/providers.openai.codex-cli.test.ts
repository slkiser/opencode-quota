import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { rowsFromProviderResult } from "../src/core/rows.js";
import type { QuotaRow, QuotaSnapshot } from "../src/core/types.js";
import { pickedGroups } from "../src/gui/surfaces-model.js";
import { readCodexCliAuth } from "../src/lib/codex-cli-auth.js";
import { type CredentialRow, readCredentialRows } from "../src/lib/opencode-auth.js";
import { openaiProvider } from "../src/providers/openai.js";
import { defaultSettings } from "../src/settings/schema.js";
import { rowValueText } from "../src/view/format.js";
import { lineText, sidebarPanel, statusLayout, statusLineInput } from "../src/view/text.js";
import { fakeHttp, requestHeader } from "./helpers/provider-fetch.js";
import { createProviderAvailabilityContext } from "./helpers/provider-test-harness.js";

vi.mock("../src/lib/opencode-auth.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/opencode-auth.js")>()),
  readCredentialRows: vi.fn(),
}));

vi.mock("../src/lib/codex-cli-auth.js", { spy: true });

const readRows = vi.mocked(readCredentialRows);
const NOW_MS = Date.parse("2026-01-01T00:00:00.000Z");
const homes: string[] = [];

/** "Sign in with ChatGPT": the login whose token ChatGPT's usage endpoint rejects (#316). */
function sharingRow(accessToken = "opencode-token"): CredentialRow {
  return {
    id: "sharing-id",
    integrationId: "openai",
    label: "OpenAI",
    active: true,
    value: { type: "oauth", methodID: "chatgpt-token-sharing", access: accessToken },
  };
}

/** A token shaped like a JWT, so its claims can be read without a real signature. */
function jwt(claims: Record<string, unknown>): string {
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `header.${payload}.signature`;
}

function accountToken(accountId: string): string {
  return jwt({ "https://api.openai.com/auth": { chatgpt_account_id: accountId } });
}

/** Stubs `CODEX_HOME`, with an `auth.json` for `tokens` when given. */
function codexHome(tokens?: Record<string, unknown>): string {
  const home = mkdtempSync(join(tmpdir(), "codex-home-"));
  homes.push(home);
  vi.stubEnv("CODEX_HOME", home);
  if (tokens) writeFileSync(join(home, "auth.json"), JSON.stringify({ tokens }));
  return home;
}

/** ChatGPT's usage reply: a 5h window with 42% left plus a week with 90% left. */
function usageReply() {
  return {
    plan_type: "plus",
    rate_limit: {
      primary_window: { used_percent: 58, limit_window_seconds: 18_000, reset_at: 1_767_236_400 },
      secondary_window: {
        used_percent: 10,
        limit_window_seconds: 604_800,
        reset_at: 1_767_840_000,
      },
    },
  };
}

async function fetchRows(rows: readonly CredentialRow[], codexCliSource = true) {
  readRows.mockResolvedValueOnce([...rows]);
  return rowsFromProviderResult(
    "openai",
    await openaiProvider.fetch(
      createProviderAvailabilityContext({
        configOverrides: { openaiCodexCliSource: codexCliSource },
      }),
    ),
    NOW_MS,
  );
}

/** id, percent left or the row's text. */
function summary(rows: QuotaRow[]) {
  return rows.map((row) => [row.id, row.percentRemaining ?? row.text]);
}

function resolveIdentity(enabled?: boolean) {
  const policy = openaiProvider.cachePolicy;
  if (policy?.kind !== "resolved-auth") throw new Error("Expected resolved-auth policy");
  return policy.resolveIdentity(
    createProviderAvailabilityContext({ configOverrides: { openaiCodexCliSource: enabled } }),
    {},
  );
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW_MS, toFake: ["Date"] });
  readRows.mockReset().mockResolvedValue([]);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("OpenAI quota from the Codex CLI sign-in", () => {
  it("queries ChatGPT with the CLI token when the OpenCode login is Sign in with ChatGPT", async () => {
    codexHome({ access_token: "cli-token", account_id: "acct-cli" });
    const http = fakeHttp(() => usageReply());

    const fetched = await fetchRows([sharingRow()]);

    expect(summary(fetched.rows)).toEqual([
      ["openai.five_hour", 42],
      ["openai.weekly", 90],
    ]);
    expect(http.mock.calls.map(([, init]) => requestHeader(init, "Authorization"))).toEqual([
      "Bearer cli-token",
    ]);
    // The source is named, so the numbers are not read as the OpenCode login's own.
    expect(fetched.debug).toEqual(
      expect.arrayContaining([
        { key: "codex_cli_state", value: "configured" },
        { key: "codex_cli_sign_in", value: "$CODEX_HOME/auth.json" },
        // Only the CLI names an account.
        { key: "codex_cli_account", value: "unknown" },
      ]),
    );
  });

  it.each([
    { name: "an unknown account", row: sharingRow() },
    { name: "a verified alias", row: { ...sharingRow(accountToken("shared")), label: "Work" } },
  ])(
    "keeps the CLI source visible when compact displays omit the plan for $name",
    async ({ row }) => {
      codexHome({ access_token: "cli-token", account_id: "shared" });
      fakeHttp(() => usageReply());
      const { rows } = await fetchRows([row]);
      const snapshot: QuotaSnapshot = {
        version: 6,
        generatedAtMs: NOW_MS,
        serverId: "test",
        revision: 1,
        resetNotices: [],
        providers: [
          { providerId: "openai", label: "OpenAI", rows, checkedAtMs: NOW_MS, refreshing: false },
        ],
      };
      const settings = defaultSettings();
      const status = statusLayout(statusLineInput(snapshot, settings, NOW_MS), 100, 0, "numbers");
      expect(status.shown.map(lineText).join(" ")).toContain("Codex CLI 42%");
      const collapsed = sidebarPanel(snapshot, settings, { width: 36, nowMs: NOW_MS, open: false });
      expect(collapsed.lines.map(lineText).join(" ")).toContain("Codex CLI");
      expect(pickedGroups(snapshot, settings, "statusLine", NOW_MS)[0]?.title).toBe("Codex CLI");
    },
  );

  it("keeps the status row when no Codex CLI sign-in exists", async () => {
    codexHome();
    const http = fakeHttp(() => usageReply());

    const fetched = await fetchRows([sharingRow()]);

    expect(summary(fetched.rows)).toEqual([
      ["openai.status", "ChatGPT quota unavailable for Sign in with ChatGPT"],
    ]);
    expect(http).not.toHaveBeenCalled();
    // The search itself is reported, so "no numbers" answers "was the CLI looked at?".
    expect(fetched.debug).toEqual(
      expect.arrayContaining([{ key: "codex_cli_state", value: "missing" }]),
    );
  });

  it("refuses the CLI sign-in when it belongs to another ChatGPT account", async () => {
    codexHome({ access_token: "cli-token", account_id: "acct-cli" });
    const http = fakeHttp(() => usageReply());

    const fetched = await fetchRows([sharingRow(accountToken("acct-opencode"))]);

    expect(summary(fetched.rows)).toEqual([
      [
        "openai.status",
        "ChatGPT quota unavailable: the Codex CLI sign-in belongs to a different ChatGPT account. Run `codex login` to switch it.",
      ],
    ]);
    expect(http).not.toHaveBeenCalled();
  });

  it("uses the CLI sign-in when both logins name the same account", async () => {
    codexHome({ access_token: "cli-token", account_id: "acct-shared" });
    fakeHttp(() => usageReply());

    const fetched = await fetchRows([sharingRow(accountToken("acct-shared"))]);

    expect(summary(fetched.rows)).toEqual([
      ["openai.five_hour", 42],
      ["openai.weekly", 90],
    ]);
  });

  it("names the Codex CLI as the source when no account can be compared", async () => {
    codexHome({ access_token: "cli-token", account_id: "acct-cli" });
    fakeHttp(() => usageReply());

    const fetched = await fetchRows([sharingRow()]);

    expect(fetched.rows.map((row) => row.account)).toEqual(["Codex CLI, Plus", "Codex CLI, Plus"]);
  });

  it("names the Codex CLI as the source when both logins name the same account", async () => {
    codexHome({ access_token: "cli-token", account_id: "acct-shared" });
    fakeHttp(() => usageReply());

    const fetched = await fetchRows([sharingRow(accountToken("acct-shared"))]);

    expect(new Set(fetched.rows.map((row) => row.account))).toEqual(new Set(["Codex CLI, Plus"]));
  });

  it("names the Codex CLI without a plan when ChatGPT reports none", async () => {
    codexHome({ access_token: "cli-token", account_id: "acct-cli" });
    fakeHttp(() => ({ ...usageReply(), plan_type: undefined }));

    const fetched = await fetchRows([sharingRow()]);

    expect(new Set(fetched.rows.map((row) => row.account))).toEqual(new Set(["Codex CLI"]));
  });

  it.each([
    ["plus", "Plus"],
    ["edu_pro", "Edu Pro"],
    ["promax", "Pro (Max)"],
  ])("keeps a user's alias next to the Codex CLI source for %s", async (plan, label) => {
    codexHome({ access_token: "cli-token", account_id: "acct-cli" });
    fakeHttp(() => ({ ...usageReply(), plan_type: plan }));

    const fetched = await fetchRows([{ ...sharingRow(accountToken("acct-cli")), label: "Work" }]);

    expect(new Set(fetched.rows.map((row) => row.account))).toEqual(
      new Set([`Work (Codex CLI, ${label})`]),
    );
  });

  it.each([
    { alias: "a".repeat(53), plan: "sci_plus", expected: "Academic Researchers Plus" },
    { alias: "a".repeat(71), plan: "edu_pro", expected: "Edu Pro" },
    { alias: "😀".repeat(80), plan: "plus", expected: "Plus" },
    { alias: "😀".repeat(81), plan: "plus", expected: "Plus" },
    { alias: "", plan: "x".repeat(120), expected: `Codex CLI, ${"x".repeat(68)}` },
  ])("bounds composed OpenAI account names for $plan", async ({ alias, plan, expected }) => {
    codexHome({ access_token: "cli-token", account_id: "acct-cli" });
    fakeHttp(() => ({ ...usageReply(), plan_type: plan }));

    const fetched = await fetchRows([
      { ...sharingRow(accountToken("acct-cli")), label: alias ? alias : "OpenAI" },
    ]);

    expect(fetched.rows).toHaveLength(2);
    const account = fetched.rows[0]?.account ?? "";
    expect([...account].length).toBeLessThanOrEqual(80);
    expect(account).toContain(expected);
    expect(account).toContain("Codex CLI");
  });

  it("retains a long alias and source while truncating the alias first", async () => {
    const alias = "Work".repeat(30);
    codexHome({ access_token: "cli-token", account_id: "acct-cli" });
    fakeHttp(() => ({ ...usageReply(), plan_type: "sci_plus" }));

    const fetched = await fetchRows([{ ...sharingRow(accountToken("acct-cli")), label: alias }]);

    expect(fetched.rows).toHaveLength(2);
    const account = fetched.rows[0]?.account ?? "";
    expect(account).toBe(`${alias.slice(0, 41)} (Codex CLI, Academic Researchers Plus)`);
    expect(fetched.rows[0]?.accountWithoutPlan).toBe(`${alias.slice(0, 68)} (Codex CLI)`);
    expect([...account].length).toBe(80);
  });

  it("drops an oversized alias cleanly when no plan is reported", async () => {
    const alias = "Work".repeat(30);
    codexHome({ access_token: "cli-token", account_id: "acct-cli" });
    fakeHttp(() => ({ ...usageReply(), plan_type: undefined }));

    const fetched = await fetchRows([{ ...sharingRow(accountToken("acct-cli")), label: alias }]);

    const account = fetched.rows[0]?.account ?? "";
    expect(account).toBe(`${alias.slice(0, 68)} (Codex CLI)`);
    expect(account).not.toMatch(/^ \(/u);
    expect(account).not.toContain("  ");
    expect(Array.from(account)).toHaveLength(80);
  });

  it("drops the alias cleanly when a Codex CLI plan leaves no room", async () => {
    codexHome({ access_token: "cli-token", account_id: "acct-cli" });
    fakeHttp(() => ({ ...usageReply(), plan_type: "x".repeat(80) }));

    const fetched = await fetchRows([{ ...sharingRow(accountToken("acct-cli")), label: "Work" }]);

    const account = fetched.rows[0]?.account ?? "";
    expect(account).toBe(`Codex CLI, ${"x".repeat(69)}`);
    expect(account).not.toContain("(");
    expect(account).not.toContain("  ");
    expect(Array.from(account)).toHaveLength(80);
  });

  it("names the command that renews a rejected CLI sign-in", async () => {
    codexHome({ access_token: "stale-token", account_id: "acct-cli" });
    fakeHttp(
      () => new Response(JSON.stringify({ error: { code: "no_matching_rule" } }), { status: 401 }),
    );

    const fetched = await fetchRows([sharingRow()]);

    expect(fetched.rows).toEqual([]);
    expect(JSON.stringify(fetched.error)).toContain("codex login");
  });

  it("reports a Codex CLI file that cannot be used instead of querying", async () => {
    const home = codexHome();
    writeFileSync(join(home, "auth.json"), "{ not json");
    const http = fakeHttp(() => usageReply());

    const fetched = await fetchRows([sharingRow()]);

    expect(summary(fetched.rows)).toEqual([
      [
        "openai.status",
        expect.stringContaining("ChatGPT quota unavailable for Sign in with ChatGPT"),
      ],
    ]);
    expect(http).not.toHaveBeenCalled();
  });
});

describe("OpenAI cache identity with the Codex CLI fallback", () => {
  it("never caches a different CLI sign-in under an earlier identity", async () => {
    const policy = openaiProvider.cachePolicy;
    if (policy?.kind !== "resolved-auth") throw new Error("Expected resolved-auth policy");
    readRows.mockResolvedValue([sharingRow()]);
    const http = fakeHttp(() => usageReply());
    const ctx = createProviderAvailabilityContext({
      configOverrides: { openaiCodexCliSource: true },
    });
    const home = codexHome({ access_token: "first-token" });
    await policy.resolveIdentity(ctx, {});
    writeFileSync(
      join(home, "auth.json"),
      JSON.stringify({ tokens: { access_token: "second-token" } }),
    );
    const result = await openaiProvider.fetch(ctx);
    expect(http).not.toHaveBeenCalled();
    expect(
      result.accounts.flatMap((account) => account.rows).some((row) => row.type !== "status"),
    ).toBe(false);
  });

  it("does not query after the cache login lookup fails", async () => {
    const policy = openaiProvider.cachePolicy;
    if (policy.kind !== "resolved-auth") throw new Error("Expected resolved-auth policy");
    const ctx = createProviderAvailabilityContext({
      configOverrides: { openaiCodexCliSource: true },
    });
    codexHome({ access_token: "cli-token" });
    const http = fakeHttp(() => usageReply());
    readRows
      .mockRejectedValueOnce(new Error("login lookup failed"))
      .mockResolvedValue([sharingRow()]);
    await expect(policy.resolveIdentity(ctx, {})).rejects.toThrow("login lookup failed");
    const result = await openaiProvider.fetch(ctx);
    expect(http).not.toHaveBeenCalled();
    expect(result.accounts[0]?.rows[0]?.text).toContain("Refresh quota");
  });

  it("still serves a verified CLI sign-in when a second unrelated OpenAI login fails to resolve", async () => {
    const policy = openaiProvider.cachePolicy;
    if (policy.kind !== "resolved-auth") throw new Error("Expected resolved-auth policy");
    const home = codexHome({ access_token: "token-a", account_id: "acct-a" });
    const rows = [
      sharingRow(accountToken("acct-a")),
      {
        ...sharingRow(),
        id: "broken-api",
        label: "Broken",
        active: false,
        value: { type: "api" as const, key: "" },
        resolveError: "credential store unreadable",
      },
    ];
    readRows.mockResolvedValue(rows);
    const http = fakeHttp(() => usageReply());
    const ctx = createProviderAvailabilityContext({
      configOverrides: { openaiCodexCliSource: true },
    });

    // The broken second login legitimately yields a null whole-provider identity (memory-only).
    expect(await policy.resolveIdentity(ctx, {})).toBeNull();
    const fetched = await openaiProvider.fetch(ctx);
    expect(http).toHaveBeenCalledTimes(1);
    expect(fetched.accounts[0]?.rows[0]).toMatchObject({ key: "five_hour", percentRemaining: 42 });

    // Switching the CLI sign-in mid-check is still refused even when the second login is broken.
    const switchedCtx = createProviderAvailabilityContext({
      configOverrides: { openaiCodexCliSource: true },
    });
    expect(await policy.resolveIdentity(switchedCtx, {})).toBeNull();
    writeFileSync(
      join(home, "auth.json"),
      JSON.stringify({ tokens: { access_token: "token-b", account_id: "acct-a" } }),
    );
    const blocked = await openaiProvider.fetch(switchedCtx);
    expect(http).toHaveBeenCalledTimes(1);
    expect(blocked.accounts[0]?.rows[0]?.text).toContain("Refresh quota");
  });

  it("changes when the CLI sign-in switches to another account", async () => {
    readRows.mockResolvedValue([sharingRow()]);
    const home = codexHome({ access_token: "token-a", account_id: "acct-a" });

    const identity = () => resolveIdentity(true);

    const first = await identity();
    writeFileSync(
      join(home, "auth.json"),
      JSON.stringify({ tokens: { access_token: "token-b", account_id: "acct-b" } }),
    );
    const second = await identity();
    // The same file again: an unchanged sign-in must not cool the cache on every refresh.
    const third = await identity();

    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
    expect(third).toBe(second);
  });
});

describe("OpenAI Codex CLI source switched off (the default)", () => {
  it("keeps the status row, reads no file, sends no request and says it is off", async () => {
    // A usable CLI file is there, so only the setting keeps it unread.
    codexHome({ access_token: "cli-token", account_id: "acct-cli" });
    const http = fakeHttp(() => usageReply());

    const fetched = await fetchRows([sharingRow()], false);

    expect(summary(fetched.rows)).toEqual([
      ["openai.status", "ChatGPT quota unavailable for Sign in with ChatGPT"],
    ]);
    expect(http).not.toHaveBeenCalled();
    expect(fetched.debug).toEqual(
      expect.arrayContaining([{ key: "codex_cli_state", value: "off" }]),
    );
    expect(fetched.debug?.map(({ key }) => key)).not.toContain("codex_cli_sign_in");
    expect(readCodexCliAuth).not.toHaveBeenCalled();
  });

  it("does not read the CLI file for the cache identity", async () => {
    readRows.mockResolvedValue([sharingRow()]);
    const home = codexHome({ access_token: "token-a", account_id: "acct-a" });

    const first = await resolveIdentity();
    writeFileSync(
      join(home, "auth.json"),
      JSON.stringify({ tokens: { access_token: "token-b", account_id: "acct-b" } }),
    );

    // Switching the CLI sign-in changes nothing while the source is off.
    expect(await resolveIdentity()).toBe(first);
    expect(await resolveIdentity(false)).toBe(first);
    expect(readCodexCliAuth).not.toHaveBeenCalled();
  });
});

describe("Codex CLI account boundaries", () => {
  it("shows only the CLI name for a single unverified login, even with an alias", async () => {
    codexHome({ access_token: "cli-token" });
    fakeHttp(() => usageReply());
    const fetched = await fetchRows([{ ...sharingRow(), label: "Work" }]);
    expect(fetched.rows.map((row) => row.account)).toEqual(["Codex CLI, Plus", "Codex CLI, Plus"]);
    expect(fetched.debug).toContainEqual({ key: "codex_cli_account", value: "unknown" });
  });

  it("refuses every unknown match across multiple logins, including an inactive API key", async () => {
    codexHome({ access_token: "cli-token", account_id: "acct-cli" });
    const http = fakeHttp(() => usageReply());
    for (const other of [sharingRow().value, { type: "api", key: "test" }]) {
      const fetched = await fetchRows([
        sharingRow(),
        { ...sharingRow(), id: "other", active: false, value: other },
      ]);
      expect(fetched.rows[0]?.text).toContain("cannot verify");
      expect(fetched.rows.map((row) => row.id)).toEqual(["openai.status", "openai.status"]);
    }
    expect(http).not.toHaveBeenCalled();
  });

  it("queries only the verified match alongside an unknown and a different account", async () => {
    codexHome({ access_token: "cli-token", account_id: "acct-cli" });
    const http = fakeHttp(() => usageReply());
    const fetched = await fetchRows([
      sharingRow(),
      { ...sharingRow(accountToken("acct-cli")), id: "same", label: "Work", active: false },
      { ...sharingRow(accountToken("other-account")), id: "other", active: false },
    ]);
    expect(http).toHaveBeenCalledTimes(1);
    expect(fetched.rows[0]?.text).toContain("cannot verify");
    expect(fetched.rows.at(-1)?.text).toContain("codex login");
    expect(
      fetched.rows.filter((row) => row.percentRemaining !== undefined).map((row) => row.account),
    ).toEqual(["Work (Codex CLI, Plus)", "Work (Codex CLI, Plus)"]);
    expect(fetched.debug).toContainEqual({ key: "codex_cli_account", value: "unknown" });
  });

  it("does not use a CLI account that conflicts with the stored login or token claims", async () => {
    const http = fakeHttp(() => usageReply());
    codexHome({ access_token: "cli-token", account_id: "cli" });
    for (const fields of [
      { accountId: "other" },
      { account_id: "other" },
      { access: jwt({ chatgpt_account_id: "other" }) },
    ]) {
      const fetched = await fetchRows([
        { ...sharingRow(), value: { ...sharingRow().value, ...fields } },
      ]);
      expect(fetched.debug).toContainEqual({ key: "codex_cli_account", value: "different" });
      expect(fetched.rows[0]?.text).toContain("codex login");
    }
    codexHome({ access_token: accountToken("other"), account_id: "cli" });
    const conflict = await fetchRows([sharingRow(accountToken("cli"))]);
    expect(conflict.rows[0]?.text).toContain("codex login");
    expect(http).not.toHaveBeenCalled();
  });

  it("never selects an API key even if it carries the token-sharing method name", async () => {
    codexHome({ access_token: "cli-token" });
    const http = fakeHttp(() => usageReply());
    const fetched = await fetchRows([
      { ...sharingRow(), value: { type: "api", methodID: "chatgpt-token-sharing", key: "test" } },
    ]);
    expect(fetched.rows[0]?.text).toContain("API key");
    expect(readCodexCliAuth).not.toHaveBeenCalled();
    expect(http).not.toHaveBeenCalled();
  });

  it("reports expiry without querying, refreshing, or writing the file", async () => {
    const home = codexHome({ access_token: jwt({ exp: NOW_MS / 1000 }), refresh_token: "unused" });
    const path = join(home, "auth.json");
    const before = readFileSync(path, "utf8");
    const http = fakeHttp(() => usageReply());
    const fetched = await fetchRows([sharingRow()]);
    expect(fetched.debug).toContainEqual({
      key: "codex_cli_expires_at",
      value: new Date(NOW_MS).toISOString(),
    });
    expect(JSON.stringify(fetched.error)).toContain("codex login");
    expect(http).not.toHaveBeenCalled();
    expect(readFileSync(path, "utf8")).toBe(before);
  });

  it("redacts echoed secrets and leaves out the login hint on network errors", async () => {
    const home = codexHome({ access_token: "private-token", account_id: "private-account" });
    fakeHttp(() => {
      throw new Error("offline private-token private-account");
    });
    const fetched = await fetchRows([sharingRow()]);
    expect(fetched.error?.code).toBe("network");
    expect(JSON.stringify(fetched)).not.toMatch(/private-token|private-account|codex login/u);
    expect(JSON.stringify(fetched)).not.toContain(home);
  });

  it.each([2592000, 2628000])(
    "keeps monthly windows of %i seconds and rounds displayed CLI credits",
    async (seconds) => {
      codexHome({ access_token: "cli-token" });
      fakeHttp(() => ({
        plan_type: "plus",
        rate_limit: { primary_window: { limit_window_seconds: seconds, used_percent: 10 } },
        credits: { has_credits: true, balance: "51217.9053020000" },
      }));
      const { rows } = await fetchRows([sharingRow()]);
      expect(rows[0]).toMatchObject({
        id: "openai.monthly",
        percentRemaining: 90,
        account: "Codex CLI, Plus",
      });
      expect(rows[1]).toMatchObject({
        id: "openai.codex_credits",
        amount: { decimal: "51217.9053020000" },
        account: "Codex CLI, Plus",
      });
      expect(rowValueText(rows[1]!)).toBe("51,217.91 credits left");
    },
  );
});
