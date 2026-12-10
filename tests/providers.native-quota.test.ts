import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { rowsFromProviderResult } from "../src/core/rows.js";
import type { QuotaSnapshot } from "../src/core/types.js";
import { displayOf, limitCards } from "../src/gui/limits-model.js";
import { readAntigravityUsage } from "../src/lib/antigravity-cli.js";
import { findNativeBinary, runNativeQuota } from "../src/lib/native-quota-process.js";
import { type CredentialRow, readCredentialRows } from "../src/lib/opencode-auth.js";
import { buildQuotaExportFromSnapshot } from "../src/lib/quota-export.js";
import { googleAgyProvider } from "../src/providers/google-agy.js";
import { openaiProvider } from "../src/providers/openai.js";
import { createProviderAvailabilityContext } from "./helpers/provider-test-harness.js";

vi.mock("../src/lib/opencode-auth.js", async (original) => ({
  ...(await original<typeof import("../src/lib/opencode-auth.js")>()),
  readCredentialRows: vi.fn(async () => []),
}));

// Use real child processes and pipes, with the vendor binaries replaced by an inline fixture.
const fixture = String.raw`
(() => {
  const { createInterface } = require("node:readline");
  const { args, scenario, reply } = JSON.parse(process.argv[1]);
  const emit = (data) => console.log(JSON.stringify(data));
  if (scenario === "timeout") {
    setInterval(() => {}, 1000);
    return;
  }
  if (scenario === "malformed") {
    console.log("unexpected stdout sk-test-secret");
    return;
  }
  if (args[0] === "usage") {
    if (scenario === "unsupported") {
      console.error('unknown command "usage" sk-test-secret');
      process.exitCode = 1;
    } else {
      emit(reply);
    }
    return;
  }

  const lines = createInterface({ input: process.stdin });
  let initialized = false;
  lines.on("line", (line) => {
    const request = JSON.parse(line);
    if (request.method === "initialize") {
      // Responses can arrive split across chunks, with notifications interleaved.
      process.stdout.write('{"id":1,');
      setTimeout(() => {
        console.log('"result":{}}');
        emit({method: "account/rateLimits/updated", params: {rateLimits: {}}});
      }, 5);
    } else if (request.method === "initialized") {
      initialized = true;
    } else if (request.method === "account/rateLimits/read" && initialized && request.id === 2) {
      emit(reply);
    }
  });
  if (scenario === "linger") setInterval(() => {}, 1000);
})();
`;

vi.mock("../src/lib/native-quota-process.js", async (original) => {
  const actual = await original<typeof import("../src/lib/native-quota-process.js")>();
  return {
    ...actual,
    findNativeBinary: vi.fn(),
    runNativeQuota: vi.fn((options) =>
      actual.runNativeQuota({
        ...options,
        binary: process.execPath,
        args: ["-e", fixture, JSON.stringify({ args: options.args, scenario, reply })],
      }),
    ),
  };
});

const NOW = Date.parse("2026-12-10T12:00:00Z");
const RESET_SECONDS = NOW / 1000 + 7200;
const sharing: CredentialRow = {
  id: "chatgpt",
  integrationId: "openai",
  label: "OpenCode ChatGPT",
  active: true,
  value: { type: "oauth", methodID: "chatgpt-token-sharing", access: "opencode-secret" },
};
let reply: unknown;
let scenario: string;

function runtimeContext(providerId: string, timeoutMs = 5000) {
  return createProviderAvailabilityContext({
    providerIds: [providerId],
    configOverrides: { requestTimeoutMs: timeoutMs },
  });
}

function codexResponse(result: Record<string, unknown>) {
  return { id: 2, result };
}

function agyResponse(groups: unknown[]) {
  return { status: "SUCCESS", command: { name: "usage", data: { groups } } };
}

function codexWindow(usedPercent: number, windowDurationMins: number | null) {
  return { usedPercent, windowDurationMins, resetsAt: RESET_SECONDS };
}

function snapshotOf(
  providerId: string,
  label: string,
  rows: QuotaSnapshot["providers"][number]["rows"],
): QuotaSnapshot {
  return {
    version: 6,
    providers: [{ providerId, label, rows, refreshing: false, okAtMs: NOW }],
    currentModelProviderIds: [providerId],
    resetNotices: [],
    generatedAtMs: NOW,
    serverId: "test",
    revision: 1,
  };
}

async function openaiRows(timeoutMs?: number) {
  const result = await openaiProvider.fetch(runtimeContext("openai", timeoutMs));
  return rowsFromProviderResult("openai", result, NOW);
}

async function agyRows(timeoutMs?: number) {
  const result = await googleAgyProvider.fetch(runtimeContext("antigravity-acp", timeoutMs));
  return rowsFromProviderResult("google-agy", result, NOW);
}

beforeEach(() => {
  scenario = "ok";
  reply = undefined;
  vi.clearAllMocks();
  vi.mocked(findNativeBinary).mockReturnValue(process.execPath);
  vi.mocked(readCredentialRows).mockResolvedValue([sharing]);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Codex quota for OpenCode's ChatGPT sign-in", () => {
  it("exports every metered bucket and renders its windows in Desktop", async () => {
    scenario = "linger";
    const main = {
      limitId: "codex",
      primary: codexWindow(20, 300),
      secondary: codexWindow(75, 10_080),
      credits: { hasCredits: true, balance: "1250.5", unlimited: false },
      individualLimit: { remainingPercent: 90, resetsAt: RESET_SECONDS },
    };
    reply = codexResponse({
      accountId: "should-not-export-account-id",
      rateLimits: main,
      rateLimitsByLimitId: {
        codex: main,
        "codex-spark": {
          limitName: "Spark",
          primary: codexWindow(60, 15),
          secondary: codexWindow(25, null),
        },
      },
      rateLimitResetCredits: { availableCount: 2, credits: [{ id: "opaque-id" }] },
    });
    const network = vi.fn();
    vi.stubGlobal("fetch", network);
    const ctx = runtimeContext("openai");
    const fetched = await openaiRows();
    const snapshot = snapshotOf("openai", "OpenAI", fetched.rows);
    const exported = buildQuotaExportFromSnapshot(snapshot, NOW);

    expect(runNativeQuota).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ args: ["app-server", "--listen", "stdio://"], timeoutMs: 5000 }),
    );
    expect(network).not.toHaveBeenCalled();
    expect(openaiProvider.cachePolicy.kind).toBe("resolved-auth");
    if (openaiProvider.cachePolicy.kind === "resolved-auth") {
      expect(await openaiProvider.cachePolicy.resolveIdentity(ctx, {})).toBeNull();
    }
    expect(fetched.error).toBeUndefined();
    expect(limitCards(snapshot, displayOf(snapshot), NOW)[0]).toMatchObject({
      account: "Codex CLI",
      rows: expect.arrayContaining([
        expect.objectContaining({ id: "openai.five_hour", percent: 80 }),
        expect.objectContaining({ id: "openai.codex.codex-spark.primary", percent: 40 }),
      ]),
    });
    expect(exported.providers.openai).toMatchObject({
      status: "ok",
      entries: [
        {
          id: "openai.five_hour",
          percentRemaining: 80,
          windowDurationMinutes: 300,
          resetAt: RESET_SECONDS,
          acquisitionMethod: "local_cli",
        },
        { id: "openai.weekly", percentRemaining: 25, windowDurationMinutes: 10_080 },
        { id: "openai.codex_spend_limit", percentRemaining: 90, resetAt: RESET_SECONDS },
        { id: "openai.codex_credits", value: "1,250.5 credits left" },
        { id: "openai.codex.codex-spark.primary", percentRemaining: 40, windowDurationMinutes: 15 },
        { id: "openai.codex.codex-spark.secondary", percentRemaining: 75 },
        { id: "openai.codex_reset_credits", value: "2 credits left" },
      ],
    });
    expect(JSON.stringify(exported)).not.toMatch(
      /opaque-id|should-not-export-account-id|opencode-secret/u,
    );
  });

  it("accepts the single-bucket schema and checks one CLI session alongside legacy logins", async () => {
    vi.mocked(readCredentialRows).mockResolvedValue([
      sharing,
      { ...sharing, id: "another-chatgpt", active: false },
      {
        ...sharing,
        id: "legacy",
        label: "Legacy",
        active: false,
        value: { type: "oauth", access: "old-token" },
      },
    ]);
    const network = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            plan_type: "plus",
            rate_limit: { primary_window: { used_percent: 33, limit_window_seconds: 18000 } },
          }),
        ),
    );
    vi.stubGlobal("fetch", network);
    reply = codexResponse({ rateLimits: { primary: codexWindow(10, 300) } });

    const fetched = await openaiRows();
    expect(runNativeQuota).toHaveBeenCalledTimes(1);
    expect(network).toHaveBeenCalledTimes(1);
    expect(fetched.rows).toMatchObject([
      { account: "Codex CLI", percentRemaining: 90, method: "local_cli" },
      { account: "Legacy (Plus)", percentRemaining: 67, method: "remote_api" },
    ]);
  });

  it("reports a missing binary without a network request", async () => {
    vi.mocked(findNativeBinary).mockReturnValue(undefined);
    expect((await openaiRows()).error).toMatchObject({
      code: "local_tool",
      tool: "Codex CLI",
      missing: true,
    });
    expect(runNativeQuota).not.toHaveBeenCalled();
  });

  it.each([
    {
      message: "codex account authentication required to read rate limits sk-test-secret",
      code: "login_expired",
    },
    { message: "server returned sk-test-secret", code: "bad_response" },
  ])("normalizes RPC errors to $code without exposing the reply", async ({ message, code }) => {
    reply = { id: 2, error: { code: -32600, message } };
    const fetched = await openaiRows();
    expect(fetched.error?.code).toBe(code);
    expect(JSON.stringify(fetched)).not.toContain("sk-test-secret");
  });

  it("handles invalid JSON and empty results", async () => {
    scenario = "malformed";
    expect((await openaiRows()).error?.code).toBe("bad_response");
    scenario = "ok";
    reply = codexResponse({});
    expect((await openaiRows()).error?.code).toBe("bad_response");
  });

  it("stops an unresponsive app-server at the deadline", async () => {
    scenario = "timeout";
    expect((await openaiRows(300)).error?.code).toBe("timeout");
  });
});

describe("Antigravity CLI quota for ACP", () => {
  it("keeps shared pools, per-model windows and remaining counts through the export", async () => {
    const ctx = runtimeContext("antigravity-acp");
    const resetIso = new Date(RESET_SECONDS * 1000).toISOString();
    reply = agyResponse([
      {
        name: "Gemini Models",
        description: "Models within this group: Gemini Flash, Gemini Pro",
        buckets: [
          {
            id: "gemini-weekly",
            window: "weekly",
            remaining_fraction: 0.5025,
            reset_time: resetIso,
          },
          {
            id: "gemini-5h",
            window: "5h",
            remaining_fraction: 1,
            reset_time: "1970-01-01T00:00:00Z",
          },
        ],
      },
      {
        name: "Claude and GPT models",
        buckets: [
          { id: "3p-weekly", window: "weekly", remaining_fraction: 0, reset_time: resetIso },
          { id: "3p-5h", window: "5h", remaining_fraction: 0.99, disabled: true },
        ],
      },
      {
        name: "Gemini Argon",
        buckets: [
          { id: "argon-weekly", window: "weekly", remaining_amount: 42, reset_time: resetIso },
        ],
      },
    ]);
    expect(await googleAgyProvider.isAvailable(ctx)).toBe(true);
    expect(googleAgyProvider.matchesCurrentModel?.("antigravity-acp/gemini")).toBe(true);
    expect(googleAgyProvider.cachePolicy.kind).toBe("resolved-auth");
    if (googleAgyProvider.cachePolicy.kind === "resolved-auth") {
      expect(await googleAgyProvider.cachePolicy.resolveIdentity(ctx, {})).toBeNull();
    }
    const fetched = await agyRows();
    const snapshot = snapshotOf("google-agy", "Google AGY", fetched.rows);
    const exported = buildQuotaExportFromSnapshot(snapshot, NOW);

    expect(runNativeQuota).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ args: ["usage", "--json"], timeoutMs: 5000 }),
    );
    expect(fetched.error).toBeUndefined();
    expect(limitCards(snapshot, displayOf(snapshot), NOW)[0]).toMatchObject({
      current: true,
      rows: expect.arrayContaining([
        expect.objectContaining({ id: "google-agy.gemini.weekly", percent: expect.closeTo(50.25) }),
        expect.objectContaining({
          id: "google-agy.gemini_argon.weekly",
          value: "42 left",
          resetsAtMs: RESET_SECONDS * 1000,
        }),
      ]),
    });
    expect(exported.providers["google-agy"]).toMatchObject({
      status: "ok",
      entries: [
        {
          id: "google-agy.gemini.weekly",
          percentRemaining: expect.closeTo(50.25),
          resetAt: RESET_SECONDS,
          windowDurationMinutes: 10_080,
        },
        { id: "google-agy.gemini.five_hour", percentRemaining: 100, windowDurationMinutes: 300 },
        { id: "google-agy.claude_gpt.weekly", percentRemaining: 0 },
        {
          id: "google-agy.gemini_argon.weekly",
          renderType: "value",
          remaining: { decimal: "42", unit: { kind: "count", unit: "unit" } },
        },
      ],
    });
    expect(fetched.rows[1]?.resetsAt).toBeUndefined();
  });

  it.skipIf(process.platform !== "linux")(
    "discovers the Snap alias outside PATH and invokes it by its alias name",
    async () => {
      const snapBin = await mkdtemp(join(tmpdir(), "quota-snap-bin-"));
      try {
        const launcher = join(snapBin, "snap");
        const alias = join(snapBin, "agy");
        await writeFile(
          launcher,
          [
            "#!/bin/sh",
            '[ "${0##*/}" = agy ] && [ "$1 $2" = "usage --json" ] || exit 1',
            `printf '%s\\n' '${JSON.stringify(agyResponse([]))}'`,
          ].join("\n") + "\n",
          { mode: 0o700 },
        );
        await symlink(launcher, alias);
        vi.stubEnv("AGY_BIN", undefined);
        vi.stubEnv("PATH", "");
        const actual = await vi.importActual<typeof import("../src/lib/native-quota-process.js")>(
          "../src/lib/native-quota-process.js",
        );
        // Redirect the system directory into the fixture without changing discovery or spawn.
        vi.mocked(findNativeBinary).mockImplementationOnce((name, override, directories) =>
          actual.findNativeBinary(
            name,
            override,
            directories?.filter((dir) => dir === "/snap/bin").map(() => snapBin),
          ),
        );
        vi.mocked(runNativeQuota).mockImplementationOnce(actual.runNativeQuota);

        await expect(readAntigravityUsage(5000)).resolves.toEqual([]);
        expect(runNativeQuota).toHaveBeenCalledWith(expect.objectContaining({ binary: alias }));
      } finally {
        await rm(snapBin, { recursive: true, force: true });
      }
    },
  );

  it("honors the ACP binary override and reports a missing executable", async () => {
    const executable = process.execPath;
    expect(isAbsolute(executable)).toBe(true);
    vi.stubEnv("AGY_BIN", executable);
    vi.mocked(findNativeBinary).mockReturnValue(undefined);
    expect((await agyRows()).error).toMatchObject({
      code: "local_tool",
      tool: "Antigravity CLI",
      missing: true,
    });
    expect(findNativeBinary).toHaveBeenCalledWith("agy", executable, expect.any(Array));
  });

  it.each([
    { mode: "unsupported", code: "local_tool" },
    { mode: "malformed", code: "bad_response" },
    { mode: "timeout", code: "timeout" },
  ])("handles $mode without exposing process output", async ({ mode, code }) => {
    scenario = mode;
    const fetched = await agyRows(mode === "timeout" ? 300 : 5000);
    expect(fetched.error?.code).toBe(code);
    expect(JSON.stringify(fetched)).not.toContain("sk-test-secret");
  });

  it("handles a signed-out CLI and unexpected schema", async () => {
    reply = { status: "ERROR", response: "Authentication required: sk-test-secret" };
    const failed = await agyRows();
    expect(failed.error?.code).toBe("login_expired");
    expect(JSON.stringify(failed)).not.toContain("sk-test-secret");
    reply = { status: "SUCCESS", command: { name: "usage", data: {} } };
    expect((await agyRows()).error?.code).toBe("bad_response");
  });
});
