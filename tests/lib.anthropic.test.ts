import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const httpMocks = vi.hoisted(() => ({
  fetchResponse: vi.fn(),
}));

const authMocks = vi.hoisted(() => ({
  readAuthFileCached: vi.fn(),
}));

const identityMocks = vi.hoisted(() => ({
  deriveResolvedAuthIdentity: vi.fn(
    async (params: { providerId: string }) => `identity:${params.providerId}`,
  ),
  composeResolvedAuthIdentities: vi.fn(
    async (params: { providerId: string; identities: readonly string[] }) =>
      `composed:${params.providerId}:${params.identities.join("|")}`,
  ),
}));

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  buildClaudeCommandInvocation,
  clearAnthropicDiagnosticsCacheForTests,
  getAnthropicDiagnostics,
  hasAnthropicCredentialsConfigured,
  parseOAuthUsageResponse,
  parseUsageResponse,
  queryAnthropicQuota,
  resolveAnthropicAuthIdentity,
} from "../src/lib/anthropic.js";
import { fetchWithTimeout } from "../src/lib/http.js";
import fableWeeklyUsage from "./fixtures/anthropic/fable-weekly.sanitized.json";
import noFiveHourUsage from "./fixtures/anthropic/no-five-hour-limit.sanitized.json";
import noWeeklyLimitUsage from "./fixtures/anthropic/no-weekly-limit.sanitized.json";

vi.mock("child_process", () => ({
  execFile: vi.fn(),
}));

vi.mock("fs/promises", () => ({
  readFile: vi.fn(),
}));

vi.mock("../src/lib/opencode-auth.js", () => ({
  readAuthFileCached: authMocks.readAuthFileCached,
}));

vi.mock("../src/lib/http.js", () => ({
  fetchWithTimeout: vi.fn(
    async (
      _url: string,
      options: {
        consume: (response: Response, signal: AbortSignal) => Promise<unknown> | unknown;
      },
    ) => {
      const response = await httpMocks.fetchResponse();
      return await options.consume(response, new AbortController().signal);
    },
  ),
}));

vi.mock("../src/lib/resolved-auth-identity.js", () => identityMocks);

type ExecSequenceStep = {
  stdout?: string;
  stderr?: string;
  code?: number | string;
  errorMessage?: string;
  killed?: boolean;
};

const ANTHROPIC_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";

const execFileMock = vi.mocked(execFile);
const readFileMock = vi.mocked(readFile);
const readAuthFileCachedMock = authMocks.readAuthFileCached;
const fetchWithTimeoutMock = vi.mocked(fetchWithTimeout);
const fetchResponseMock = httpMocks.fetchResponse;
const originalProcessPlatformDescriptor = Object.getOwnPropertyDescriptor(process, "platform");

function setProcessPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, "platform", {
    configurable: true,
    value: platform,
  });
}

function mockExecSequence(steps: ExecSequenceStep[]): void {
  execFileMock.mockImplementation((_file, _args, _options, callback) => {
    const step = steps.shift();
    if (!step) {
      throw new Error("Unexpected execFile call");
    }

    const error =
      step.code === undefined
        ? null
        : Object.assign(new Error(step.errorMessage ?? `Command failed: ${String(step.code)}`), {
            code: step.code,
            killed: step.killed ?? false,
          });

    callback(error, step.stdout ?? "", step.stderr ?? "");
    return {} as never;
  });
}

function mockJsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(body),
    text: vi.fn().mockResolvedValue(JSON.stringify(body)),
  } as unknown as Response;
}

function mockInvalidJsonResponse(status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockRejectedValue(new Error("invalid json")),
    text: vi.fn().mockResolvedValue("{"),
  } as unknown as Response;
}

function mockOAuthResponse(status: number, body: string, retryAfter?: string): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(retryAfter === undefined ? {} : { "Retry-After": retryAfter }),
    json: vi.fn(),
    text: vi.fn().mockResolvedValue(body),
  } as unknown as Response;
}

function authenticatedWithoutQuotaSteps(count: number): ExecSequenceStep[] {
  return Array.from({ length: count }, () => [
    { stdout: "claude 1.2.3\n" },
    { stdout: JSON.stringify({ authenticated: true }) },
  ]).flat();
}

beforeEach(() => {
  vi.stubEnv("CLAUDE_CONFIG_DIR");
  vi.stubEnv("CLAUDE_SECURESTORAGE_CONFIG_DIR");
  readAuthFileCachedMock.mockResolvedValue(null);
});

afterEach(() => {
  vi.useRealTimers();
  execFileMock.mockReset();
  readFileMock.mockReset();
  readAuthFileCachedMock.mockReset();
  fetchWithTimeoutMock.mockClear();
  fetchResponseMock.mockReset();
  clearAnthropicDiagnosticsCacheForTests();
  if (originalProcessPlatformDescriptor) {
    Object.defineProperty(process, "platform", originalProcessPlatformDescriptor);
  }
});

describe("parseUsageResponse", () => {
  it("parses the current five_hour / seven_day response shape", () => {
    const result = parseUsageResponse({
      five_hour: { utilization: 57, resets_at: "2026-03-25T18:00:00.000Z" },
      seven_day: { utilization: 12, resets_at: "2026-04-01T00:00:00.000Z" },
    });

    expect(result).not.toBeNull();
    expect(result?.five_hour?.percentRemaining).toBe(43);
    expect(result?.five_hour?.resetTimeIso).toBe("2026-03-25T18:00:00.000Z");
    expect(result?.seven_day?.percentRemaining).toBe(88);
    expect(result?.seven_day?.resetTimeIso).toBe("2026-04-01T00:00:00.000Z");
  });

  it("parses nested quota roots and extra alias fields", () => {
    const result = parseUsageResponse({
      quota: {
        fiveHour: { usedPercent: "35", resetAt: "2026-03-25T18:00:00.000Z" },
        sevenDay: { percent_used: 15, resetsAt: "2026-04-01T00:00:00.000Z" },
      },
    });

    expect(result?.five_hour?.percentRemaining).toBe(65);
    expect(result?.five_hour?.resetTimeIso).toBe("2026-03-25T18:00:00.000Z");
    expect(result?.seven_day?.percentRemaining).toBe(85);
    expect(result?.seven_day?.resetTimeIso).toBe("2026-04-01T00:00:00.000Z");
  });

  it("parses enabled extra usage as remaining quota", () => {
    const result = parseUsageResponse(
      {
        five_hour: { utilization: 57 },
        seven_day: { utilization: 12 },
        extra_usage: { is_enabled: true, utilization: 37.8 },
      },
      { includeExtraUsage: true },
    );

    expect(result?.extra_usage).toEqual({ percentRemaining: 62 });
  });

  it.each([
    { utilization: 0, percentRemaining: 100 },
    { utilization: 100, percentRemaining: 0 },
  ])(
    "preserves extra usage boundary utilization $utilization",
    ({ utilization, percentRemaining }) => {
      const result = parseUsageResponse(
        {
          five_hour: { utilization: 57 },
          seven_day: { utilization: 12 },
          extra_usage: { is_enabled: true, utilization },
        },
        { includeExtraUsage: true },
      );

      expect(result?.extra_usage).toEqual({ percentRemaining });
    },
  );

  it("ignores disabled or invalid extra usage without dropping quota windows", () => {
    for (const extraUsage of [
      undefined,
      { is_enabled: false, utilization: 37 },
      { is_enabled: true, utilization: "not-a-number" },
      { is_enabled: true, utilization: 101 },
      { is_enabled: true, utilization: -1 },
    ]) {
      const result = parseUsageResponse(
        {
          five_hour: { utilization: 57 },
          seven_day: { utilization: 12 },
          extra_usage: extraUsage,
        },
        { includeExtraUsage: true },
      );

      expect(result?.five_hour?.percentRemaining).toBe(43);
      expect(result?.seven_day?.percentRemaining).toBe(88);
      expect(result?.extra_usage).toBeUndefined();
    }
  });

  it("ignores extra usage aliases and string utilization values", () => {
    for (const extraUsage of [
      { is_enabled: true, used_percentage: 37 },
      { is_enabled: true, usedPercent: 37 },
      { is_enabled: true, utilization: "37" },
    ]) {
      const result = parseUsageResponse(
        {
          five_hour: { utilization: 57 },
          seven_day: { utilization: 12 },
          extra_usage: extraUsage,
        },
        { includeExtraUsage: true },
      );

      expect(result?.extra_usage).toBeUndefined();
    }
  });

  it("ignores camelCase extraUsage in OAuth payloads", () => {
    const result = parseUsageResponse(
      {
        five_hour: { utilization: 57 },
        seven_day: { utilization: 12 },
        extraUsage: { is_enabled: true, utilization: 37 },
      },
      { includeExtraUsage: true },
    );

    expect(result?.extra_usage).toBeUndefined();
  });

  it("parses the exact Fable weekly_scoped window from a sanitized response", () => {
    const result = parseOAuthUsageResponse(fableWeeklyUsage);

    expect(parseUsageResponse(fableWeeklyUsage)).not.toHaveProperty("fable_weekly");
    expect(result).toEqual({
      success: true,
      five_hour: {
        percentRemaining: 58,
        resetTimeIso: "2026-07-21T14:10:00.268Z",
      },
      seven_day: {
        percentRemaining: 72,
        resetTimeIso: "2026-07-27T07:00:00.268Z",
      },
      fable_weekly: {
        percentRemaining: 98,
        resetTimeIso: "2026-07-27T07:00:00.268Z",
      },
    });
  });

  it("keeps the existing windows when Fable scoped data is absent or malformed", () => {
    const withoutFable = parseOAuthUsageResponse({
      five_hour: { utilization: 20 },
      seven_day: { utilization: 30 },
      limits: [
        {
          kind: "weekly_scoped",
          percent: 40,
          scope: { model: { display_name: "Opus" } },
        },
        {
          kind: "weekly_scoped",
          percent: 40,
          scope: { model: { display_name: "Claude Fable 5" } },
        },
        {
          kind: "weekly_scoped",
          percent: "not-a-number",
          scope: { model: { display_name: "Fable" } },
        },
      ],
    });

    expect(withoutFable).toEqual({
      success: true,
      five_hour: { percentRemaining: 80, resetTimeIso: undefined },
      seven_day: { percentRemaining: 70, resetTimeIso: undefined },
    });
  });

  it("accepts a zero-percent Fable window without a reset timestamp", () => {
    const result = parseOAuthUsageResponse({
      five_hour: { utilization: 20 },
      seven_day: { utilization: 30 },
      limits: [
        {
          kind: "weekly_scoped",
          percent: 0,
          resets_at: null,
          scope: { model: { display_name: "Fable" } },
          is_active: false,
        },
      ],
    });

    expect(result?.fable_weekly).toEqual({
      percentRemaining: 100,
      resetTimeIso: undefined,
    });
  });

  it("drops invalid reset timestamps and only caps percent remaining above 100", () => {
    const result = parseUsageResponse({
      usage: {
        five_hour: { used_percentage: 120, resets_at: "\u001b[31mbad-reset" },
        seven_day: { used_percent: -10, reset_at: "not-a-date" },
      },
    });

    expect(result?.five_hour?.percentRemaining).toBe(-20);
    expect(result?.five_hour?.resetTimeIso).toBeUndefined();
    expect(result?.seven_day?.percentRemaining).toBe(100);
    expect(result?.seven_day?.resetTimeIso).toBeUndefined();
  });

  it("returns null when required quota windows are missing or invalid", () => {
    expect(parseUsageResponse(null)).toBeNull();
    expect(parseUsageResponse("bad-shape")).toBeNull();
    expect(
      parseUsageResponse({
        rate_limits: {
          five_hour: { used_percentage: "nope" },
          seven_day: { utilization: 12 },
        },
      }),
    ).toBeNull();
    expect(
      parseUsageResponse({
        rateLimits: {
          fiveHour: { used_percentage: 30 },
        },
      }),
    ).toBeNull();
  });

  it.each([
    ["both windows null", { five_hour: null, seven_day: null }],
    ["a weekly window without a five-hour key", { seven_day: { utilization: 33 } }],
    ["a five-hour window without a weekly key", { five_hour: { utilization: 33 } }],
    ["a null weekly window without a five-hour key", { seven_day: null }],
    ["a null five-hour window next to a malformed weekly one", { five_hour: null, seven_day: {} }],
  ])("returns null for %s", (_label, data) => {
    expect(parseUsageResponse(data)).toBeNull();
    expect(parseOAuthUsageResponse(data)).toBeNull();
  });

  it("parses the weekly windows of a plan without a 5-hour limit (five_hour: null)", () => {
    const weekly = { percentRemaining: 67, resetTimeIso: "2026-11-06T19:59:59.979Z" };
    expect(parseOAuthUsageResponse(noFiveHourUsage)).toEqual({
      success: true,
      seven_day: weekly,
      fable_weekly: { percentRemaining: 100, resetTimeIso: "2026-11-06T19:59:59.979Z" },
    });
    expect(parseOAuthUsageResponse(noFiveHourUsage)).not.toHaveProperty("five_hour");
  });

  it("parses the five-hour window of a plan without a weekly limit (seven_day: null)", () => {
    expect(parseOAuthUsageResponse(noWeeklyLimitUsage)).toEqual({
      success: true,
      five_hour: { percentRemaining: 88, resetTimeIso: "2026-07-21T14:10:00.268Z" },
      extra_usage: { percentRemaining: 75 },
      fable_weekly: { percentRemaining: 98, resetTimeIso: "2026-07-27T07:00:00.268Z" },
    });
  });

  it.each([
    ["five_hour: null", noFiveHourUsage],
    ["seven_day: null", noWeeklyLimitUsage],
    ["camelCase fiveHour: null", { fiveHour: null, sevenDay: { utilization: 33 } }],
    ["seven_day: null without extras", { five_hour: { utilization: 12 }, seven_day: null }],
  ])("leaves a Claude CLI reply with %s to the usage endpoint", (_label, data) => {
    expect(parseUsageResponse(data, { includeExtraUsage: true })).toBeNull();
  });

  it.each([
    { used_credits: 50_000, monthly_limit: 200_000, percentRemaining: 75 },
    { used_credits: 0, monthly_limit: 200_000, percentRemaining: 100 },
    { used_credits: 200_000, monthly_limit: 200_000, percentRemaining: 0 },
  ])(
    "parses extra usage without utilization from $used_credits of $monthly_limit credits",
    ({ used_credits, monthly_limit, percentRemaining }) => {
      const result = parseOAuthUsageResponse({
        five_hour: { utilization: 57 },
        seven_day: null,
        extra_usage: { is_enabled: true, utilization: null, used_credits, monthly_limit },
      });

      expect(result?.extra_usage).toEqual({ percentRemaining });
    },
  );

  it("prefers extra usage utilization over the used credits", () => {
    const result = parseOAuthUsageResponse({
      five_hour: { utilization: 57 },
      seven_day: { utilization: 12 },
      extra_usage: { is_enabled: true, utilization: 10, used_credits: 50, monthly_limit: 100 },
    });

    expect(result?.extra_usage).toEqual({ percentRemaining: 90 });
  });

  it.each([
    { is_enabled: false, used_credits: 1, monthly_limit: 100 },
    { is_enabled: true, utilization: null, used_credits: 1, monthly_limit: 0 },
    { is_enabled: true, utilization: null, used_credits: 101, monthly_limit: 100 },
    { is_enabled: true, utilization: null, used_credits: "1", monthly_limit: 100 },
    { is_enabled: true, utilization: null, monthly_limit: 100 },
  ])("ignores unusable extra usage credits %j", (extraUsage) => {
    const result = parseOAuthUsageResponse({
      five_hour: { utilization: 57 },
      seven_day: { utilization: 12 },
      extra_usage: extraUsage,
    });

    expect(result?.five_hour?.percentRemaining).toBe(43);
    expect(result?.extra_usage).toBeUndefined();
  });
});

describe("Claude CLI diagnostics", () => {
  it("keeps direct Claude CLI quota uncached without an account identity", async () => {
    mockExecSequence([
      { stdout: "claude 1.2.3\n" },
      {
        stdout: JSON.stringify({
          authenticated: true,
          quota: {
            five_hour: { used_percentage: 10 },
            seven_day: { used_percentage: 20 },
          },
        }),
      },
    ]);

    await expect(resolveAnthropicAuthIdentity()).resolves.toBeNull();
    expect(identityMocks.deriveResolvedAuthIdentity).not.toHaveBeenCalled();
  });

  it("derives identity for the OpenCode OAuth winner when Claude CLI is unavailable", async () => {
    mockExecSequence([{ code: "ENOENT", errorMessage: "spawn claude ENOENT" }]);
    readAuthFileCachedMock.mockResolvedValue({
      anthropic: { type: "oauth", access: "opencode-access-secret" },
    });

    const identity = await resolveAnthropicAuthIdentity();

    expect(identityMocks.deriveResolvedAuthIdentity).toHaveBeenCalledWith({
      providerId: "anthropic:opencode-auth",
      principal: { kind: "credential", value: "opencode-access-secret" },
    });
    expect(identity).not.toContain("opencode-access-secret");
  });

  it("composes both credentials when authenticated Claude may receive OAuth fallback", async () => {
    setProcessPlatform("linux");
    mockExecSequence(authenticatedWithoutQuotaSteps(1));
    readAuthFileCachedMock.mockResolvedValue({
      anthropic: { type: "oauth", access: "opencode-access-secret" },
    });
    readFileMock.mockResolvedValue(
      JSON.stringify({ claudeAiOauth: { accessToken: "claude-access-secret" } }),
    );

    const identity = await resolveAnthropicAuthIdentity();

    expect(identityMocks.deriveResolvedAuthIdentity).toHaveBeenCalledWith({
      providerId: "anthropic:claude-credentials",
      principal: { kind: "credential", value: "claude-access-secret" },
    });
    expect(identityMocks.composeResolvedAuthIdentities).toHaveBeenCalledWith({
      providerId: "anthropic",
      identities: ["identity:anthropic:opencode-auth", "identity:anthropic:claude-credentials"],
    });
    expect(identity).not.toMatch(/opencode-access-secret|claude-access-secret/u);
  });

  it("builds a Windows-safe Claude CLI invocation for shim-based installs", () => {
    const invocation = buildClaudeCommandInvocation(
      String.raw`C:\Users\alice\AppData\Roaming\npm\claude.cmd`,
      ["auth", "status", "--json"],
      { platform: "win32", comspec: String.raw`C:\Windows\System32\cmd.exe` },
    );

    expect(invocation).toEqual({
      file: String.raw`C:\Windows\System32\cmd.exe`,
      args: [
        "/d",
        "/s",
        "/c",
        String.raw`""C:\Users\alice\AppData\Roaming\npm\claude.cmd" "auth" "status" "--json""`,
      ],
      display: String.raw`C:\Users\alice\AppData\Roaming\npm\claude.cmd auth status --json`,
      windowsVerbatimArguments: true,
    });
  });

  it("keeps Windows PATH-based Claude commands behind cmd.exe", () => {
    const invocation = buildClaudeCommandInvocation("claude.exe", ["--version"], {
      platform: "win32",
      comspec: String.raw`C:\Windows\System32\cmd.exe`,
    });

    expect(invocation).toEqual({
      file: String.raw`C:\Windows\System32\cmd.exe`,
      args: ["/d", "/s", "/c", '""claude.exe" "--version""'],
      display: "claude.exe --version",
      windowsVerbatimArguments: true,
    });
  });

  it("gives cmd.exe one /c command line that /s can unwrap", () => {
    const { args } = buildClaudeCommandInvocation("claude", ["auth", "status", "--json"], {
      platform: "win32",
      comspec: String.raw`C:\Windows\System32\cmd.exe`,
    });

    // `/s` drops the first and last quote; what is left must still quote every word.
    expect(args[3]).toMatch(/^".*"$/u);
    expect(args[3]?.slice(1, -1)).toBe('"claude" "auth" "status" "--json"');
  });

  it.each([
    ["a .cmd shim", String.raw`C:\Users\alice\AppData\Roaming\npm\claude.cmd`, true],
    ["the default claude from PATH", undefined, true],
    ["a .exe run directly", "C:/Users/alice/.local/bin/claude.exe", false],
  ])(
    "passes the command line of %s to execFile verbatim only when cmd.exe runs it",
    async (_label, binaryPath, verbatim) => {
      setProcessPlatform("win32");
      mockExecSequence([
        { stdout: "2.1.123 (Claude Code)\n" },
        {
          stdout: JSON.stringify({
            authenticated: true,
            quota: {
              five_hour: { used_percentage: 10 },
              seven_day: { used_percentage: 20 },
            },
          }),
        },
      ]);

      await getAnthropicDiagnostics(binaryPath === undefined ? undefined : { binaryPath });

      expect(execFileMock).toHaveBeenCalledTimes(2);
      for (const [, , options] of execFileMock.mock.calls) {
        if (verbatim) expect(options).toMatchObject({ windowsVerbatimArguments: true });
        else expect(options).not.toHaveProperty("windowsVerbatimArguments");
      }
    },
  );

  it("executes configured Windows Claude .exe paths directly", () => {
    const invocation = buildClaudeCommandInvocation(
      "C:/Users/alice/.local/bin/claude.exe",
      ["auth", "status", "--json"],
      { platform: "win32", comspec: String.raw`C:\Windows\System32\cmd.exe` },
    );

    expect(invocation).toEqual({
      file: "C:/Users/alice/.local/bin/claude.exe",
      args: ["auth", "status", "--json"],
      display: "C:/Users/alice/.local/bin/claude.exe auth status --json",
    });
  });

  it("probes configured Windows Claude .exe paths without cmd wrapping", async () => {
    setProcessPlatform("win32");
    mockExecSequence([
      { stdout: "2.1.123 (Claude Code)\n" },
      {
        stdout: JSON.stringify({
          authenticated: true,
          quota: {
            five_hour: { used_percentage: 10 },
            seven_day: { used_percentage: 20 },
          },
        }),
      },
    ]);

    const diagnostics = await getAnthropicDiagnostics({
      binaryPath: " C:/Users/alice/.local/bin/claude.exe ",
    });

    expect(diagnostics.installed).toBe(true);
    expect(diagnostics.version).toBe("2.1.123");
    expect(diagnostics.authStatus).toBe("authenticated");
    expect(diagnostics.quotaSupported).toBe(true);
    expect(diagnostics.checkedCommands).toEqual([
      "C:/Users/alice/.local/bin/claude.exe --version",
      "C:/Users/alice/.local/bin/claude.exe auth status --json",
    ]);
    expect(execFileMock).toHaveBeenNthCalledWith(
      1,
      "C:/Users/alice/.local/bin/claude.exe",
      ["--version"],
      expect.any(Object),
      expect.any(Function),
    );
    expect(execFileMock).toHaveBeenNthCalledWith(
      2,
      "C:/Users/alice/.local/bin/claude.exe",
      ["auth", "status", "--json"],
      expect.any(Object),
      expect.any(Function),
    );
  });

  it("hides the console window of Windows Claude CLI checks", async () => {
    setProcessPlatform("win32");
    mockExecSequence([
      { stdout: "2.1.123 (Claude Code)\n" },
      { stdout: JSON.stringify({ authenticated: true }) },
    ]);

    await getAnthropicDiagnostics({
      binaryPath: String.raw`C:\Users\alice\AppData\Roaming\npm\claude.cmd`,
    });

    expect(execFileMock).toHaveBeenCalledTimes(2);
    for (const call of execFileMock.mock.calls) {
      expect(call[2]).toMatchObject({ windowsHide: true });
    }
  });

  it("reports missing Claude CLI as unavailable without quota data", async () => {
    mockExecSequence([
      {
        code: "ENOENT",
        errorMessage: "spawn claude ENOENT",
      },
    ]);

    const diagnostics = await getAnthropicDiagnostics();

    expect(diagnostics).toEqual({
      installed: false,
      version: null,
      authStatus: "unknown",
      quotaSupported: false,
      quotaSource: "none",
      checkedCommands: ["claude --version"],
      message: "Claude CLI (`claude`) is not installed or not on PATH.",
    });
    await expect(hasAnthropicCredentialsConfigured()).resolves.toBe(false);
    await expect(queryAnthropicQuota()).resolves.toBeNull();
  });

  it("uses OpenCode Anthropic OAuth when Claude CLI is unavailable", async () => {
    mockExecSequence([
      {
        code: "ENOENT",
        errorMessage: "spawn claude ENOENT",
      },
    ]);
    readAuthFileCachedMock.mockResolvedValue({
      anthropic: { type: "oauth", access: "opencode-access-token", expires: Date.now() + 60_000 },
    });
    fetchResponseMock.mockResolvedValue(
      mockJsonResponse({
        five_hour: { utilization: 20 },
        seven_day: { utilization: 30 },
      }),
    );

    await expect(hasAnthropicCredentialsConfigured()).resolves.toBe(true);
    expect(execFileMock).not.toHaveBeenCalled();
    expect(readFileMock).not.toHaveBeenCalled();
    expect(fetchWithTimeoutMock).not.toHaveBeenCalled();

    const diagnostics = await getAnthropicDiagnostics();

    expect(diagnostics.installed).toBe(false);
    expect(diagnostics.authStatus).toBe("unknown");
    expect(diagnostics.quotaSupported).toBe(true);
    expect(diagnostics.quotaSource).toBe("opencode-auth-oauth-api");
    expect(diagnostics.oauthCredentialSource).toBe("opencode-auth");
    expect(diagnostics.quota?.five_hour.percentRemaining).toBe(80);
    expect(diagnostics.quota?.seven_day.percentRemaining).toBe(70);
    await expect(queryAnthropicQuota()).resolves.toMatchObject({ success: true });
    expect(execFileMock).toHaveBeenCalledTimes(1);
    expect(readFileMock).not.toHaveBeenCalled();
    expect(fetchWithTimeoutMock).toHaveBeenCalledTimes(1);
  });

  it("reports an OpenCode OAuth failure when Claude CLI is unavailable", async () => {
    mockExecSequence([
      {
        code: "ENOENT",
        errorMessage: "spawn claude ENOENT",
      },
    ]);
    readAuthFileCachedMock.mockResolvedValue({
      anthropic: { type: "oauth", access: "opencode-access-token", expires: Date.now() + 60_000 },
    });
    fetchResponseMock.mockResolvedValue(mockOAuthResponse(429, "rate limited", "30"));

    const diagnostics = await getAnthropicDiagnostics();
    expect(diagnostics.authStatus).toBe("unknown");
    expect(diagnostics.oauthCredentialSource).toBe("opencode-auth");
    expect(diagnostics.message).toContain("Anthropic API error 429: rate limited");

    await expect(queryAnthropicQuota()).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining("Anthropic API error 429: rate limited"),
    });
  });

  it("uses a configured Claude binary path for probe commands", async () => {
    mockExecSequence([
      {
        code: "ENOENT",
        errorMessage: "spawn /Applications/Claude Code.app/Contents/MacOS/claude ENOENT",
      },
    ]);

    const diagnostics = await getAnthropicDiagnostics({
      binaryPath: " /Applications/Claude Code.app/Contents/MacOS/claude ",
    });

    expect(diagnostics.checkedCommands).toEqual([
      '"/Applications/Claude Code.app/Contents/MacOS/claude" --version',
    ]);
    expect(diagnostics.message).toContain("/Applications/Claude Code.app/Contents/MacOS/claude");
  });

  it("reports unauthenticated Claude CLI status", async () => {
    mockExecSequence([
      { stdout: "claude 1.2.3\n" },
      {
        code: 1,
        stderr: "Not logged in. Run `claude auth login` to continue.",
      },
    ]);

    const diagnostics = await getAnthropicDiagnostics();

    expect(diagnostics.installed).toBe(true);
    expect(diagnostics.version).toBe("1.2.3");
    expect(diagnostics.authStatus).toBe("unauthenticated");
    expect(diagnostics.quotaSupported).toBe(false);
    expect(diagnostics.message).toContain("claude auth login");
    await expect(hasAnthropicCredentialsConfigured()).resolves.toBe(false);
    await expect(queryAnthropicQuota()).resolves.toBeNull();
    expect(readFileMock).not.toHaveBeenCalled();
    expect(fetchWithTimeoutMock).not.toHaveBeenCalled();
  });

  it("returns quota data when Claude auth status JSON includes quota windows", async () => {
    mockExecSequence([
      { stdout: "claude 1.2.3\n" },
      {
        stdout: JSON.stringify({
          authenticated: true,
          quota: {
            five_hour: {
              used_percentage: 57,
              resets_at: "2026-03-25T18:00:00.000Z",
            },
            seven_day: {
              usedPercentage: 12,
              resetsAt: "2026-04-01T00:00:00.000Z",
            },
            extra_usage: { is_enabled: true, utilization: 37.8 },
          },
        }),
      },
    ]);

    const diagnostics = await getAnthropicDiagnostics();
    expect(diagnostics.installed).toBe(true);
    expect(diagnostics.authStatus).toBe("authenticated");
    expect(diagnostics.quotaSupported).toBe(true);
    expect(diagnostics.quotaSource).toBe("claude-auth-status-json");
    expect(diagnostics.quota?.five_hour.percentRemaining).toBe(43);
    expect(diagnostics.quota?.seven_day.percentRemaining).toBe(88);
    expect(diagnostics.quota?.extra_usage).toBeUndefined();

    const quota = await queryAnthropicQuota();
    expect(quota?.success).toBe(true);
    if (quota?.success) {
      expect(quota.five_hour.percentRemaining).toBe(43);
      expect(quota.seven_day.percentRemaining).toBe(88);
    }
    await expect(hasAnthropicCredentialsConfigured()).resolves.toBe(true);
    expect(fetchWithTimeoutMock).not.toHaveBeenCalled();
  });

  it("keeps Anthropic availability local-only when only the OAuth fallback can provide quota", async () => {
    mockExecSequence([
      { stdout: "claude 1.2.3\n" },
      {
        stdout: JSON.stringify({
          authenticated: true,
        }),
      },
    ]);

    await expect(hasAnthropicCredentialsConfigured()).resolves.toBe(true);
    expect(readFileMock).not.toHaveBeenCalled();
    expect(fetchWithTimeoutMock).not.toHaveBeenCalled();
  });

  it.each([
    [undefined, join(homedir(), ".claude")],
    ["", ""],
    [" ./cafe\u0301/work/ ", " ./caf\u00e9/work/ "],
    [String.raw`C:\Users\example\.claude-work`, String.raw`C:\Users\example\.claude-work`],
  ] as const)("reads config %j and isolates caches", async (config, directory) => {
    setProcessPlatform("linux");
    mockExecSequence(authenticatedWithoutQuotaSteps(2));
    readFileMock.mockResolvedValue(
      JSON.stringify({ claudeAiOauth: { accessToken: "fake-token" } }),
    );
    fetchResponseMock.mockResolvedValue(mockJsonResponse(fableWeeklyUsage));
    await getAnthropicDiagnostics();
    vi.stubEnv("CLAUDE_CONFIG_DIR", config);
    const diagnostics = await getAnthropicDiagnostics();
    expect(readFileMock.mock.lastCall).toEqual([join(directory, ".credentials.json"), "utf8"]);
    expect(execFileMock).toHaveBeenCalledTimes(config === undefined ? 2 : 4);
    expect(diagnostics.quotaSource).toBe("claude-credentials-oauth-api");
  });

  it.each([
    [undefined, undefined, ""],
    ["", undefined, ""],
    [" ./cafe\u0301/../work/ ", undefined, "-98f31abc"],
    ["./work", "", ""],
    ["./work", " ./secure\u0301/ ", "-57003dc5"],
    [undefined, " ./secure\u0301/ ", "-57003dc5"],
  ])("selects the Keychain service (%j, %j)", async (config, secure, suffix) => {
    setProcessPlatform("darwin");
    vi.stubEnv("CLAUDE_CONFIG_DIR", config);
    vi.stubEnv("CLAUDE_SECURESTORAGE_CONFIG_DIR", "./previous-secure-storage");
    const steps = [...authenticatedWithoutQuotaSteps(1), { code: 44 }];
    mockExecSequence([...steps, ...steps]);
    readFileMock.mockRejectedValue(Object.assign(new Error("missing"), { code: "ENOENT" }));
    await getAnthropicDiagnostics();
    vi.stubEnv("CLAUDE_SECURESTORAGE_CONFIG_DIR", secure);
    const diagnostics = await getAnthropicDiagnostics();
    const service = `Claude Code-credentials${suffix}`;
    expect(execFileMock.mock.lastCall?.slice(0, 2)).toEqual([
      "security",
      ["find-generic-password", "-s", service, "-w"],
    ]);
    expect(execFileMock).toHaveBeenCalledTimes(6);
    expect(diagnostics.message).toContain(`macOS Keychain service ${service} or`);
  });

  it("falls back to Claude OAuth usage when local Claude auth omits quota windows", async () => {
    setProcessPlatform("linux");
    mockExecSequence([
      { stdout: "claude 1.2.3\n" },
      {
        stdout: JSON.stringify({
          authenticated: true,
        }),
      },
    ]);
    readFileMock.mockResolvedValue(
      JSON.stringify({
        claudeAiOauth: {
          accessToken: "oauth-access-token",
        },
      }),
    );
    fetchResponseMock.mockResolvedValue(
      mockJsonResponse({
        ...fableWeeklyUsage,
        extra_usage: { is_enabled: true, utilization: 37.8 },
      }),
    );

    const diagnostics = await getAnthropicDiagnostics();
    expect(diagnostics.installed).toBe(true);
    expect(diagnostics.authStatus).toBe("authenticated");
    expect(diagnostics.quotaSupported).toBe(true);
    expect(diagnostics.quotaSource).toBe("claude-credentials-oauth-api");
    expect(diagnostics.quota?.five_hour.percentRemaining).toBe(58);
    expect(diagnostics.quota?.five_hour.resetTimeIso).toBe("2026-07-21T14:10:00.268Z");
    expect(diagnostics.quota?.seven_day.percentRemaining).toBe(72);
    expect(diagnostics.quota?.seven_day.resetTimeIso).toBe("2026-07-27T07:00:00.268Z");
    expect(diagnostics.quota?.extra_usage).toEqual({ percentRemaining: 62 });
    expect(diagnostics.quota?.fable_weekly).toEqual({
      percentRemaining: 98,
      resetTimeIso: "2026-07-27T07:00:00.268Z",
    });
    expect(fetchWithTimeoutMock).toHaveBeenCalledWith(ANTHROPIC_USAGE_URL, {
      request: {
        headers: {
          Authorization: "Bearer oauth-access-token",
          "anthropic-beta": "oauth-2025-04-20",
        },
      },
      timeoutMs: undefined,
      consume: expect.any(Function),
    });

    const quota = await queryAnthropicQuota();
    expect(quota?.success).toBe(true);
    if (quota?.success) {
      expect(quota.five_hour.percentRemaining).toBe(58);
      expect(quota.seven_day.percentRemaining).toBe(72);
      expect(quota.fable_weekly?.percentRemaining).toBe(98);
    }

    expect(execFileMock).toHaveBeenCalledTimes(2);
    expect(readFileMock).toHaveBeenCalledTimes(1);
    expect(fetchWithTimeoutMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "an Enterprise reply (seven_day: null)",
      noWeeklyLimitUsage,
      {
        success: true,
        five_hour: { percentRemaining: 88, resetTimeIso: "2026-07-21T14:10:00.268Z" },
        extra_usage: { percentRemaining: 75 },
        fable_weekly: { percentRemaining: 98, resetTimeIso: "2026-07-27T07:00:00.268Z" },
      },
    ],
    [
      "an Ultra reply (five_hour: null)",
      noFiveHourUsage,
      {
        success: true,
        seven_day: { percentRemaining: 67, resetTimeIso: "2026-11-06T19:59:59.979Z" },
        fable_weekly: { percentRemaining: 100, resetTimeIso: "2026-11-06T19:59:59.979Z" },
      },
    ],
  ])(
    "asks the usage endpoint when Claude auth status JSON carries %s",
    async (_label, usage, expectedQuota) => {
      setProcessPlatform("linux");
      mockExecSequence([
        { stdout: "claude 1.2.3\n" },
        { stdout: JSON.stringify({ authenticated: true, quota: usage }) },
      ]);
      readFileMock.mockResolvedValue(
        JSON.stringify({ claudeAiOauth: { accessToken: "oauth-access-token" } }),
      );
      fetchResponseMock.mockResolvedValue(mockJsonResponse(usage));

      const diagnostics = await getAnthropicDiagnostics();
      expect(diagnostics.quotaSupported).toBe(true);
      expect(diagnostics.quotaSource).toBe("claude-credentials-oauth-api");
      expect(diagnostics.quota).toEqual(expectedQuota);
      await expect(queryAnthropicQuota()).resolves.toEqual(expectedQuota);
      expect(execFileMock).toHaveBeenCalledTimes(2);
      expect(fetchWithTimeoutMock).toHaveBeenCalledTimes(1);
    },
  );

  it("prefers OpenCode's own Anthropic OAuth credentials over Claude Code credentials", async () => {
    setProcessPlatform("darwin");
    mockExecSequence([
      { stdout: "claude 1.2.3\n" },
      { stdout: JSON.stringify({ authenticated: true }) },
    ]);
    readAuthFileCachedMock.mockResolvedValue({
      anthropic: { type: "oauth", access: "opencode-access-token", expires: Date.now() + 60_000 },
    });
    fetchResponseMock.mockResolvedValue(
      mockJsonResponse({
        five_hour: { utilization: 20, resets_at: "2026-03-25T18:00:00.000Z" },
        seven_day: { utilization: 30, resets_at: "2026-04-01T00:00:00.000Z" },
      }),
    );

    const diagnostics = await getAnthropicDiagnostics();
    expect(diagnostics.quotaSupported).toBe(true);
    expect(diagnostics.quotaSource).toBe("opencode-auth-oauth-api");
    expect(diagnostics.quota?.five_hour.percentRemaining).toBe(80);
    expect(diagnostics.quota?.seven_day.percentRemaining).toBe(70);
    expect(fetchWithTimeoutMock).toHaveBeenCalledWith(ANTHROPIC_USAGE_URL, {
      request: {
        headers: {
          Authorization: "Bearer opencode-access-token",
          "anthropic-beta": "oauth-2025-04-20",
        },
      },
      timeoutMs: undefined,
      consume: expect.any(Function),
    });
    expect(readFileMock).not.toHaveBeenCalled();
    expect(execFileMock).toHaveBeenCalledTimes(2);
  });

  it("falls back to Claude credentials when OpenCode OAuth is rejected", async () => {
    setProcessPlatform("darwin");
    mockExecSequence([
      { stdout: "claude 1.2.3\n" },
      { stdout: JSON.stringify({ authenticated: true }) },
      {
        stdout: JSON.stringify({
          claudeAiOauth: { accessToken: "claude-keychain-token" },
        }),
      },
    ]);
    readAuthFileCachedMock.mockResolvedValue({
      anthropic: { type: "oauth", access: "revoked-opencode-token", expires: Date.now() + 60_000 },
    });
    fetchWithTimeoutMock.mockImplementationOnce(async (_url, options) => {
      const controller = new AbortController();
      controller.abort();
      return await options.consume(
        {
          ok: false,
          status: 401,
          text: vi.fn().mockRejectedValue(new Error("timed out while reading body")),
        } as unknown as Response,
        controller.signal,
      );
    });
    fetchResponseMock.mockResolvedValueOnce(
      mockJsonResponse({
        five_hour: { utilization: 10 },
        seven_day: { utilization: 20 },
      }),
    );

    const diagnostics = await getAnthropicDiagnostics();

    expect(diagnostics.quotaSupported).toBe(true);
    expect(diagnostics.quotaSource).toBe("claude-credentials-oauth-api");
    expect(diagnostics.oauthCredentialSource).toBe("claude-credentials");
    expect(diagnostics.quota?.five_hour.percentRemaining).toBe(90);
    expect(fetchWithTimeoutMock).toHaveBeenCalledTimes(2);
    expect(readFileMock).not.toHaveBeenCalled();
  });

  it("retains the Claude credential cooldown while retrying a rejected OpenCode token", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-10T12:00:00.000Z"));
    setProcessPlatform("darwin");
    mockExecSequence([
      { stdout: "claude 1.2.3\n" },
      { stdout: JSON.stringify({ authenticated: true }) },
      { stdout: JSON.stringify({ claudeAiOauth: { accessToken: "claude-keychain-token" } }) },
      { stdout: "claude 1.2.3\n" },
      { stdout: JSON.stringify({ authenticated: true }) },
      { stdout: JSON.stringify({ claudeAiOauth: { accessToken: "claude-keychain-token" } }) },
    ]);
    readAuthFileCachedMock.mockResolvedValue({
      anthropic: { type: "oauth", access: "revoked-opencode-token", expires: Date.now() + 120_000 },
    });
    fetchResponseMock
      .mockResolvedValueOnce(mockOAuthResponse(401, "revoked"))
      .mockResolvedValueOnce(mockOAuthResponse(429, "rate limited", "30"))
      .mockResolvedValueOnce(mockOAuthResponse(401, "revoked"));

    const first = await getAnthropicDiagnostics();
    expect(first.message).toContain("retry in 30s.");
    expect(fetchWithTimeoutMock).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(5_001);
    const second = await getAnthropicDiagnostics();
    expect(second.message).toContain("retry in 25s.");
    expect(fetchWithTimeoutMock).toHaveBeenCalledTimes(3);
  });

  it("falls back to Claude Code credentials when OpenCode's Anthropic OAuth token is expired", async () => {
    setProcessPlatform("darwin");
    mockExecSequence([
      { stdout: "claude 1.2.3\n" },
      { stdout: JSON.stringify({ authenticated: true }) },
      {
        stdout: JSON.stringify({
          claudeAiOauth: { accessToken: "oauth-access-token-from-keychain" },
        }),
      },
    ]);
    readAuthFileCachedMock.mockResolvedValue({
      anthropic: { type: "oauth", access: "expired-opencode-token", expires: Date.now() - 60_000 },
    });
    fetchResponseMock.mockResolvedValue(
      mockJsonResponse({
        five_hour: { utilization: 10 },
        seven_day: { utilization: 20 },
      }),
    );

    const diagnostics = await getAnthropicDiagnostics();
    expect(diagnostics.quotaSupported).toBe(true);
    expect(diagnostics.quotaSource).toBe("claude-credentials-oauth-api");
    expect(fetchWithTimeoutMock).toHaveBeenCalledWith(ANTHROPIC_USAGE_URL, {
      request: {
        headers: {
          Authorization: "Bearer oauth-access-token-from-keychain",
          "anthropic-beta": "oauth-2025-04-20",
        },
      },
      timeoutMs: undefined,
      consume: expect.any(Function),
    });
    expect(execFileMock).toHaveBeenNthCalledWith(
      3,
      "security",
      expect.any(Array),
      expect.objectContaining({ windowsHide: true }),
      expect.any(Function),
    );
  });

  it("ignores non-OAuth OpenCode Anthropic auth entries", async () => {
    setProcessPlatform("darwin");
    mockExecSequence([
      { stdout: "claude 1.2.3\n" },
      { stdout: JSON.stringify({ authenticated: true }) },
      {
        stdout: JSON.stringify({
          claudeAiOauth: { accessToken: "oauth-access-token-from-keychain" },
        }),
      },
    ]);
    readAuthFileCachedMock.mockResolvedValue({
      anthropic: { type: "api", key: "sk-ant-api-key" },
    });
    fetchResponseMock.mockResolvedValue(
      mockJsonResponse({
        five_hour: { utilization: 10 },
        seven_day: { utilization: 20 },
      }),
    );

    const diagnostics = await getAnthropicDiagnostics();
    expect(diagnostics.quotaSource).toBe("claude-credentials-oauth-api");
    expect(fetchWithTimeoutMock).toHaveBeenCalledWith(ANTHROPIC_USAGE_URL, {
      request: {
        headers: {
          Authorization: "Bearer oauth-access-token-from-keychain",
          "anthropic-beta": "oauth-2025-04-20",
        },
      },
      timeoutMs: undefined,
      consume: expect.any(Function),
    });
  });

  it("keeps the first usable credential when the usage endpoint rate limits it", async () => {
    setProcessPlatform("darwin");
    mockExecSequence([
      { stdout: "claude 1.2.3\n" },
      { stdout: JSON.stringify({ authenticated: true }) },
    ]);
    readAuthFileCachedMock.mockResolvedValue({
      anthropic: { type: "oauth", access: "opencode-access-token" },
    });
    fetchResponseMock.mockResolvedValue(
      mockOAuthResponse(429, JSON.stringify({ error: { type: "rate_limit_error" } })),
    );

    const diagnostics = await getAnthropicDiagnostics();
    expect(diagnostics.quotaSupported).toBe(false);
    expect(diagnostics.quotaSource).toBe("none");
    expect(fetchWithTimeoutMock).toHaveBeenCalledTimes(1);
    expect(execFileMock).toHaveBeenCalledTimes(2);
  });

  it("reports which credential store answered the usage probe even when it fails", async () => {
    setProcessPlatform("darwin");
    mockExecSequence([
      { stdout: "claude 1.2.3\n" },
      { stdout: JSON.stringify({ authenticated: true }) },
    ]);
    readAuthFileCachedMock.mockResolvedValue({
      anthropic: { type: "oauth", access: "opencode-access-token" },
    });
    fetchResponseMock.mockResolvedValue(
      mockOAuthResponse(429, JSON.stringify({ error: { type: "rate_limit_error" } })),
    );

    const diagnostics = await getAnthropicDiagnostics();
    expect(diagnostics.oauthCredentialSource).toBe("opencode-auth");
  });

  it("reports the Claude credential store when OpenCode has no Anthropic OAuth entry", async () => {
    setProcessPlatform("darwin");
    mockExecSequence([
      { stdout: "claude 1.2.3\n" },
      { stdout: JSON.stringify({ authenticated: true }) },
      {
        stdout: JSON.stringify({
          claudeAiOauth: { accessToken: "oauth-access-token-from-keychain" },
        }),
      },
    ]);
    fetchResponseMock.mockResolvedValue(
      mockJsonResponse({
        five_hour: { utilization: 10 },
        seven_day: { utilization: 20 },
      }),
    );

    const diagnostics = await getAnthropicDiagnostics();
    expect(diagnostics.oauthCredentialSource).toBe("claude-credentials");
  });

  it("falls back to macOS Keychain Claude OAuth credentials when local Claude auth omits quota windows", async () => {
    setProcessPlatform("darwin");
    mockExecSequence([
      { stdout: "claude 1.2.3\n" },
      {
        stdout: JSON.stringify({
          authenticated: true,
        }),
      },
      {
        stdout: JSON.stringify({
          claudeAiOauth: {
            accessToken: "oauth-access-token-from-keychain",
          },
        }),
      },
    ]);
    fetchResponseMock.mockResolvedValue(
      mockJsonResponse({
        oauth_usage: {
          fiveHour: {
            usedPercent: 25,
            resetAt: "2026-03-25T18:00:00.000Z",
          },
          sevenDay: {
            usedPercent: 40,
            resetAt: "2026-04-01T00:00:00.000Z",
          },
        },
      }),
    );

    const diagnostics = await getAnthropicDiagnostics();
    expect(diagnostics.quotaSupported).toBe(true);
    expect(diagnostics.quotaSource).toBe("claude-credentials-oauth-api");
    expect(diagnostics.quota?.five_hour.percentRemaining).toBe(75);
    expect(diagnostics.quota?.seven_day.percentRemaining).toBe(60);
    expect(fetchWithTimeoutMock).toHaveBeenCalledWith(ANTHROPIC_USAGE_URL, {
      request: {
        headers: {
          Authorization: "Bearer oauth-access-token-from-keychain",
          "anthropic-beta": "oauth-2025-04-20",
        },
      },
      timeoutMs: undefined,
      consume: expect.any(Function),
    });
    expect(readFileMock).not.toHaveBeenCalled();
    expect(execFileMock).toHaveBeenCalledTimes(3);
  });

  it("falls back to the Claude credentials file when the macOS Keychain entry is unusable", async () => {
    setProcessPlatform("darwin");
    mockExecSequence([
      { stdout: "claude 1.2.3\n" },
      {
        stdout: JSON.stringify({
          authenticated: true,
        }),
      },
      {
        stdout: JSON.stringify({
          claudeAiOauth: {},
        }),
      },
    ]);
    readFileMock.mockResolvedValue(
      JSON.stringify({
        claudeAiOauth: {
          accessToken: "oauth-access-token-from-file",
        },
      }),
    );
    fetchResponseMock.mockResolvedValue(
      mockJsonResponse({
        usage: {
          five_hour: { used_percentage: 5 },
          seven_day: { used_percentage: 10 },
        },
      }),
    );

    const diagnostics = await getAnthropicDiagnostics();
    expect(diagnostics.quotaSupported).toBe(true);
    expect(diagnostics.quota?.five_hour.percentRemaining).toBe(95);
    expect(diagnostics.quota?.seven_day.percentRemaining).toBe(90);
    expect(fetchWithTimeoutMock).toHaveBeenCalledWith(ANTHROPIC_USAGE_URL, {
      request: {
        headers: {
          Authorization: "Bearer oauth-access-token-from-file",
          "anthropic-beta": "oauth-2025-04-20",
        },
      },
      timeoutMs: undefined,
      consume: expect.any(Function),
    });
    expect(readFileMock).toHaveBeenCalledTimes(1);
    expect(execFileMock).toHaveBeenCalledTimes(3);
  });

  it("returns no quota when the Claude OAuth fallback credentials are unavailable", async () => {
    setProcessPlatform("linux");
    mockExecSequence([
      { stdout: "claude 1.2.3\n" },
      {
        stdout: JSON.stringify({
          authenticated: true,
        }),
      },
    ]);
    readFileMock.mockRejectedValue(
      Object.assign(new Error("missing credentials"), {
        code: "ENOENT",
      }),
    );

    const diagnostics = await getAnthropicDiagnostics();

    expect(diagnostics.installed).toBe(true);
    expect(diagnostics.authStatus).toBe("authenticated");
    expect(diagnostics.quotaSupported).toBe(false);
    expect(diagnostics.quotaSource).toBe("none");
    expect(diagnostics.message).toContain(
      "Claude CLI auth detected, but quota was unavailable from the local CLI and OAuth credential sources.",
    );
    expect(diagnostics.message).toContain(join(".claude", ".credentials.json"));

    const quota = await queryAnthropicQuota();
    expect(quota?.success).toBe(false);
    if (quota && !quota.success) {
      expect(quota.error).toContain(
        "Claude CLI auth detected, but quota was unavailable from the local CLI and OAuth credential sources.",
      );
      expect(quota.error).toContain(join(".claude", ".credentials.json"));
    }
    expect(fetchWithTimeoutMock).not.toHaveBeenCalled();
    expect(readFileMock).toHaveBeenCalledTimes(1);
  });

  it("includes the macOS Keychain source when Claude OAuth fallback credentials are unavailable on macOS", async () => {
    setProcessPlatform("darwin");
    mockExecSequence([
      { stdout: "claude 1.2.3\n" },
      {
        stdout: JSON.stringify({
          authenticated: true,
        }),
      },
      {
        code: 44,
        stderr: "The specified item could not be found in the keychain.",
      },
    ]);
    readFileMock.mockRejectedValue(
      Object.assign(new Error("missing credentials"), {
        code: "ENOENT",
      }),
    );

    const diagnostics = await getAnthropicDiagnostics();
    expect(diagnostics.quotaSupported).toBe(false);
    expect(diagnostics.message).toContain("Claude Code-credentials");
    expect(diagnostics.message).toContain(join(".claude", ".credentials.json"));

    const quota = await queryAnthropicQuota();
    expect(quota?.success).toBe(false);
    if (quota && !quota.success) {
      expect(quota.error).toContain("Claude Code-credentials");
      expect(quota.error).toContain(join(".claude", ".credentials.json"));
    }
    expect(fetchWithTimeoutMock).not.toHaveBeenCalled();
    expect(readFileMock).toHaveBeenCalledTimes(1);
    expect(execFileMock).toHaveBeenCalledTimes(3);
  });

  it("returns no quota when the Claude OAuth fallback access token is malformed", async () => {
    setProcessPlatform("linux");
    mockExecSequence([
      { stdout: "claude 1.2.3\n" },
      {
        stdout: JSON.stringify({
          authenticated: true,
        }),
      },
    ]);
    readFileMock.mockResolvedValue(
      JSON.stringify({
        claudeAiOauth: {
          accessToken: 123,
        },
      }),
    );

    const diagnostics = await getAnthropicDiagnostics();
    expect(diagnostics.quotaSupported).toBe(false);
    expect(diagnostics.message).toContain("Claude OAuth access token missing");

    const quota = await queryAnthropicQuota();
    expect(quota?.success).toBe(false);
    if (quota && !quota.success) {
      expect(quota.error).toContain("Claude OAuth access token missing");
    }
    expect(fetchWithTimeoutMock).not.toHaveBeenCalled();
  });

  it("returns no quota when the Claude OAuth fallback API returns a non-2xx response", async () => {
    setProcessPlatform("linux");
    mockExecSequence([
      { stdout: "claude 1.2.3\n" },
      {
        stdout: JSON.stringify({
          authenticated: true,
        }),
      },
    ]);
    readFileMock.mockResolvedValue(
      JSON.stringify({
        claudeAiOauth: {
          accessToken: "oauth-access-token",
        },
      }),
    );
    fetchResponseMock.mockResolvedValue({
      ok: false,
      status: 429,
      json: vi.fn(),
      text: vi.fn().mockResolvedValue("rate\u001b[31m limited"),
    } as unknown as Response);

    const diagnostics = await getAnthropicDiagnostics();
    expect(diagnostics.quotaSupported).toBe(false);
    expect(diagnostics.message).toContain("Anthropic API error 429: rate limited");
    expect(diagnostics.message).not.toContain("\u001b");

    const quota = await queryAnthropicQuota();
    expect(quota?.success).toBe(false);
    if (quota && !quota.success) {
      expect(quota.error).toContain("Anthropic API error 429: rate limited");
      expect(quota.error).not.toContain("\u001b");
    }
  });

  it("honors Retry-After delta-seconds and suppresses repeated OAuth usage requests", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-10T12:00:00.000Z"));
    setProcessPlatform("linux");
    mockExecSequence(authenticatedWithoutQuotaSteps(3));
    readFileMock.mockResolvedValue(
      JSON.stringify({ claudeAiOauth: { accessToken: "oauth-secret-token" } }),
    );
    fetchResponseMock
      .mockResolvedValueOnce(
        mockOAuthResponse(429, "rate limited oauth-\u001b[31msecret-token", "45"),
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          five_hour: { utilization: 10 },
          seven_day: { utilization: 20 },
        }),
      );

    const cooldownEndsAt = Date.parse("2026-07-10T12:00:45.000Z");
    const first = await getAnthropicDiagnostics();
    expect(first.message).toContain("Anthropic API error 429: rate limited [redacted]");
    expect(first.message).toContain(
      "Anthropic OAuth usage probe paused after HTTP 429; retry in 45s.",
    );
    expect(first.message).not.toContain("oauth-secret-token");
    expect(first.message).not.toContain("\u001b");
    expect(first.retryAtMs).toBe(cooldownEndsAt);

    await vi.advanceTimersByTimeAsync(5_001);
    const suppressed = await getAnthropicDiagnostics();
    expect(suppressed.message).toContain(
      "Anthropic OAuth usage probe paused after HTTP 429; retry in 40s.",
    );
    expect(suppressed.message).not.toContain("oauth-secret-token");
    expect(suppressed.retryAtMs).toBe(cooldownEndsAt);
    await expect(queryAnthropicQuota()).resolves.toMatchObject({
      success: false,
      retryAtMs: cooldownEndsAt,
    });
    expect(fetchWithTimeoutMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(40_000);
    const retried = await getAnthropicDiagnostics();
    expect(retried.quotaSupported).toBe(true);
    expect(fetchWithTimeoutMock).toHaveBeenCalledTimes(2);
  });

  it("redacts an access token reconstructed while sanitizing a request error", async () => {
    setProcessPlatform("linux");
    mockExecSequence(authenticatedWithoutQuotaSteps(1));
    readFileMock.mockResolvedValue(
      JSON.stringify({ claudeAiOauth: { accessToken: "oauth-secret-token" } }),
    );
    fetchResponseMock.mockRejectedValue(
      new Error("request failed for oauth-\u001b[31msecret-token"),
    );

    const diagnostics = await getAnthropicDiagnostics();
    expect(diagnostics.message).toContain("request failed for [redacted]");
    expect(diagnostics.message).not.toContain("oauth-secret-token");
    expect(diagnostics.message).not.toContain("\u001b");
  });

  it("honors future Retry-After HTTP dates", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-10T12:00:00.000Z"));
    setProcessPlatform("linux");
    mockExecSequence(authenticatedWithoutQuotaSteps(2));
    readFileMock.mockResolvedValue(
      JSON.stringify({ claudeAiOauth: { accessToken: "oauth-access-token" } }),
    );
    fetchResponseMock.mockResolvedValue(
      mockOAuthResponse(429, "rate limited", "Fri, 10 Jul 2026 12:02:00 GMT"),
    );

    const first = await getAnthropicDiagnostics();
    expect(first.message).toContain("retry in 120s.");

    await vi.advanceTimersByTimeAsync(5_001);
    await getAnthropicDiagnostics();
    expect(fetchWithTimeoutMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["missing", undefined],
    ["invalid", "30junk"],
    ["negative", "-1"],
    ["zero", "0"],
    ["past date", "Thu, 09 Jul 2026 12:00:00 GMT"],
  ])("uses the safe backoff floor for %s Retry-After", async (_label, retryAfter) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-10T12:00:00.000Z"));
    setProcessPlatform("linux");
    mockExecSequence(authenticatedWithoutQuotaSteps(2));
    readFileMock.mockResolvedValue(
      JSON.stringify({ claudeAiOauth: { accessToken: "oauth-access-token" } }),
    );
    fetchResponseMock.mockResolvedValue(mockOAuthResponse(429, "rate limited", retryAfter));

    const first = await getAnthropicDiagnostics();
    expect(first.message).toContain("retry in 30s.");

    await vi.advanceTimersByTimeAsync(5_001);
    await getAnthropicDiagnostics();
    expect(fetchWithTimeoutMock).toHaveBeenCalledTimes(1);
  });

  it("caps Retry-After cooldowns at fifteen minutes", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-10T12:00:00.000Z"));
    setProcessPlatform("linux");
    mockExecSequence(authenticatedWithoutQuotaSteps(1));
    readFileMock.mockResolvedValue(
      JSON.stringify({ claudeAiOauth: { accessToken: "oauth-access-token" } }),
    );
    fetchResponseMock.mockResolvedValue(mockOAuthResponse(429, "rate limited", "3600"));

    const diagnostics = await getAnthropicDiagnostics();
    expect(diagnostics.message).toContain("retry in 900s.");
  });

  it("establishes a cooldown when the 429 response body cannot be read", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-10T12:00:00.000Z"));
    setProcessPlatform("linux");
    mockExecSequence(authenticatedWithoutQuotaSteps(2));
    readFileMock.mockResolvedValue(
      JSON.stringify({ claudeAiOauth: { accessToken: "oauth-access-token" } }),
    );
    const response = mockOAuthResponse(429, "rate limited");
    vi.mocked(response.text).mockRejectedValue(new Error("body unavailable"));
    fetchResponseMock.mockResolvedValue(response);

    const first = await getAnthropicDiagnostics();
    expect(first.message).toContain("Anthropic API returned 429");
    expect(first.message).toContain("retry in 30s.");

    await vi.advanceTimersByTimeAsync(5_001);
    await getAnthropicDiagnostics();
    expect(fetchWithTimeoutMock).toHaveBeenCalledTimes(1);
  });

  it("establishes a cooldown before a timed-out 429 response body finishes", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-10T12:00:00.000Z"));
    setProcessPlatform("linux");
    mockExecSequence(authenticatedWithoutQuotaSteps(2));
    readFileMock.mockResolvedValue(
      JSON.stringify({ claudeAiOauth: { accessToken: "oauth-access-token" } }),
    );
    const response = mockOAuthResponse(429, "rate limited", "45");
    vi.mocked(response.text).mockRejectedValue(new Error("body stalled"));
    fetchWithTimeoutMock.mockImplementationOnce(async (_url, options) => {
      const controller = new AbortController();
      controller.abort();
      return await options.consume(response, controller.signal);
    });

    const first = await getAnthropicDiagnostics();
    expect(first.message).toContain("body stalled");

    await vi.advanceTimersByTimeAsync(5_001);
    const suppressed = await getAnthropicDiagnostics();
    expect(suppressed.message).toContain(
      "Anthropic OAuth usage probe paused after HTTP 429; retry in 40s.",
    );
    expect(fetchWithTimeoutMock).toHaveBeenCalledTimes(1);
  });

  it("increases fallback backoff for consecutive 429 responses", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-10T12:00:00.000Z"));
    setProcessPlatform("linux");
    mockExecSequence(authenticatedWithoutQuotaSteps(4));
    readFileMock.mockResolvedValue(
      JSON.stringify({ claudeAiOauth: { accessToken: "oauth-access-token" } }),
    );
    fetchResponseMock
      .mockResolvedValueOnce(mockOAuthResponse(429, "first"))
      .mockResolvedValueOnce(mockOAuthResponse(429, "second"))
      .mockResolvedValueOnce(
        mockJsonResponse({
          five_hour: { utilization: 10 },
          seven_day: { utilization: 20 },
        }),
      );

    const first = await getAnthropicDiagnostics();
    expect(first.message).toContain("retry in 30s.");

    await vi.advanceTimersByTimeAsync(30_001);
    const second = await getAnthropicDiagnostics();
    expect(second.message).toContain("retry in 60s.");

    await vi.advanceTimersByTimeAsync(30_001);
    await getAnthropicDiagnostics();
    expect(fetchWithTimeoutMock).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(30_000);
    await getAnthropicDiagnostics();
    expect(fetchWithTimeoutMock).toHaveBeenCalledTimes(3);
  });

  it("resets the backoff sequence after a non-429 response", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-10T12:00:00.000Z"));
    setProcessPlatform("linux");
    mockExecSequence(authenticatedWithoutQuotaSteps(4));
    readFileMock.mockResolvedValue(
      JSON.stringify({ claudeAiOauth: { accessToken: "oauth-access-token" } }),
    );
    fetchResponseMock
      .mockResolvedValueOnce(mockOAuthResponse(429, "first"))
      .mockResolvedValueOnce(mockOAuthResponse(500, "server error"))
      .mockResolvedValueOnce(mockOAuthResponse(429, "second"))
      .mockResolvedValueOnce(mockOAuthResponse(500, "server error"));

    await getAnthropicDiagnostics();
    await vi.advanceTimersByTimeAsync(30_001);
    await getAnthropicDiagnostics();
    await vi.advanceTimersByTimeAsync(5_001);
    const second429 = await getAnthropicDiagnostics();
    expect(second429.message).toContain("retry in 30s.");

    await vi.advanceTimersByTimeAsync(30_001);
    await getAnthropicDiagnostics();
    expect(fetchWithTimeoutMock).toHaveBeenCalledTimes(4);
  });

  it("deduplicates concurrent OAuth usage requests for the same observed token", async () => {
    setProcessPlatform("linux");
    mockExecSequence(authenticatedWithoutQuotaSteps(2));
    readFileMock.mockResolvedValue(
      JSON.stringify({ claudeAiOauth: { accessToken: "oauth-access-token" } }),
    );
    let resolveFetch!: (response: Response) => void;
    fetchResponseMock.mockReturnValue(
      new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      }),
    );

    const first = getAnthropicDiagnostics({ binaryPath: "claude-a" });
    const second = getAnthropicDiagnostics({ binaryPath: "claude-b" });
    await vi.waitFor(() => expect(fetchWithTimeoutMock).toHaveBeenCalledTimes(1));
    resolveFetch(
      mockJsonResponse({
        five_hour: { utilization: 10 },
        seven_day: { utilization: 20 },
      }),
    );

    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(firstResult.quotaSupported).toBe(true);
    expect(secondResult.quotaSupported).toBe(true);
    expect(fetchWithTimeoutMock).toHaveBeenCalledTimes(1);
  });

  it("reuses a successful OAuth usage reply for a minute", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-07-10T12:00:00.000Z"));
    setProcessPlatform("linux");
    mockExecSequence(authenticatedWithoutQuotaSteps(3));
    readFileMock.mockResolvedValue(
      JSON.stringify({ claudeAiOauth: { accessToken: "oauth-access-token" } }),
    );
    fetchResponseMock.mockResolvedValue(
      mockJsonResponse({
        five_hour: { utilization: 10 },
        seven_day: { utilization: 20 },
      }),
    );

    await getAnthropicDiagnostics();
    vi.setSystemTime(Date.now() + 30_000);
    const reused = await getAnthropicDiagnostics();
    expect(reused.quotaSupported).toBe(true);
    expect(reused.quota?.five_hour?.percentRemaining).toBe(90);
    expect(fetchResponseMock).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() + 30_001);
    await getAnthropicDiagnostics();
    expect(fetchResponseMock).toHaveBeenCalledTimes(2);
  });

  it("never serves a reused OAuth usage reply more than a minute after it was fetched", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const startMs = Date.parse("2026-07-10T12:00:00.000Z");
    vi.setSystemTime(startMs);
    setProcessPlatform("linux");
    mockExecSequence(authenticatedWithoutQuotaSteps(3));
    readFileMock.mockResolvedValue(
      JSON.stringify({ claudeAiOauth: { accessToken: "oauth-access-token" } }),
    );
    fetchResponseMock
      .mockResolvedValueOnce(
        mockJsonResponse({
          five_hour: { utilization: 10 },
          seven_day: { utilization: 20 },
        }),
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          five_hour: { utilization: 80 },
          seven_day: { utilization: 20 },
        }),
      );

    const fetched = await getAnthropicDiagnostics();
    expect(fetched.quota?.five_hour?.percentRemaining).toBe(90);

    vi.setSystemTime(startMs + 59_000);
    const reused = await getAnthropicDiagnostics();
    expect(reused.quota?.five_hour?.percentRemaining).toBe(90);
    expect(fetchResponseMock).toHaveBeenCalledTimes(1);

    vi.setSystemTime(startMs + 63_000);
    const refreshed = await getAnthropicDiagnostics();
    expect(refreshed.quota?.five_hour?.percentRemaining).toBe(20);
    expect(fetchResponseMock).toHaveBeenCalledTimes(2);
  });

  it("does not reuse an unusable OAuth usage reply", async () => {
    setProcessPlatform("linux");
    mockExecSequence(authenticatedWithoutQuotaSteps(2));
    readFileMock.mockResolvedValue(
      JSON.stringify({ claudeAiOauth: { accessToken: "oauth-access-token" } }),
    );
    fetchResponseMock.mockResolvedValue(mockJsonResponse({ unexpected: true }));

    await getAnthropicDiagnostics({ binaryPath: "claude-a" });
    await getAnthropicDiagnostics({ binaryPath: "claude-b" });
    expect(fetchResponseMock).toHaveBeenCalledTimes(2);
  });

  it("shares the OAuth usage probe with another loaded copy of the plugin", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-07-10T12:00:00.000Z"));
    setProcessPlatform("linux");
    mockExecSequence(authenticatedWithoutQuotaSteps(2));
    readFileMock.mockResolvedValue(
      JSON.stringify({ claudeAiOauth: { accessToken: "oauth-access-token" } }),
    );
    fetchResponseMock.mockResolvedValueOnce(mockOAuthResponse(429, "rate limited", "300"));

    await getAnthropicDiagnostics();
    vi.resetModules();
    const copy = await import("../src/lib/anthropic.js");
    const fromCopy = await copy.getAnthropicDiagnostics();
    expect(fromCopy.message).toContain("retry in 300s.");
    expect(fetchResponseMock).toHaveBeenCalledTimes(1);
    // A 6.x copy in the same process keeps its own state under its own key.
    expect(
      (globalThis as Record<symbol, unknown>)[
        Symbol.for("@slkiser/opencode-quota/anthropic-oauth-probe/v1")
      ],
    ).toBeUndefined();
  });

  it("does not apply an old token cooldown to a newly observed token", async () => {
    setProcessPlatform("linux");
    mockExecSequence(authenticatedWithoutQuotaSteps(2));
    readFileMock
      .mockResolvedValueOnce(JSON.stringify({ claudeAiOauth: { accessToken: "old-token" } }))
      .mockResolvedValueOnce(JSON.stringify({ claudeAiOauth: { accessToken: "new-token" } }));
    fetchResponseMock
      .mockResolvedValueOnce(mockOAuthResponse(429, "rate limited", "900"))
      .mockResolvedValueOnce(
        mockJsonResponse({
          five_hour: { utilization: 10 },
          seven_day: { utilization: 20 },
        }),
      );

    const first = await getAnthropicDiagnostics({ binaryPath: "claude-a" });
    expect(first.quotaSupported).toBe(false);
    const second = await getAnthropicDiagnostics({ binaryPath: "claude-b" });
    expect(second.quotaSupported).toBe(true);
    expect(fetchWithTimeoutMock).toHaveBeenCalledTimes(2);
  });

  it("clears OAuth cooldown state through the test reset helper", async () => {
    setProcessPlatform("linux");
    mockExecSequence(authenticatedWithoutQuotaSteps(2));
    readFileMock.mockResolvedValue(
      JSON.stringify({ claudeAiOauth: { accessToken: "oauth-access-token" } }),
    );
    fetchResponseMock.mockResolvedValue(mockOAuthResponse(429, "rate limited", "900"));

    await getAnthropicDiagnostics();
    clearAnthropicDiagnosticsCacheForTests();
    await getAnthropicDiagnostics();
    expect(fetchWithTimeoutMock).toHaveBeenCalledTimes(2);
  });

  it("returns no quota when the Claude OAuth fallback API returns invalid JSON", async () => {
    setProcessPlatform("linux");
    mockExecSequence([
      { stdout: "claude 1.2.3\n" },
      {
        stdout: JSON.stringify({
          authenticated: true,
        }),
      },
    ]);
    readFileMock.mockResolvedValue(
      JSON.stringify({
        claudeAiOauth: {
          accessToken: "oauth-access-token",
        },
      }),
    );
    fetchResponseMock.mockResolvedValue(mockInvalidJsonResponse());

    const diagnostics = await getAnthropicDiagnostics();
    expect(diagnostics.quotaSupported).toBe(false);
    expect(diagnostics.message).toContain("Failed to parse Anthropic quota response");

    const quota = await queryAnthropicQuota();
    expect(quota?.success).toBe(false);
    if (quota && !quota.success) {
      expect(quota.error).toContain("Failed to parse Anthropic quota response");
    }
  });

  it("returns no quota when the Claude OAuth fallback API returns an unexpected JSON shape", async () => {
    setProcessPlatform("linux");
    mockExecSequence([
      { stdout: "claude 1.2.3\n" },
      {
        stdout: JSON.stringify({
          authenticated: true,
        }),
      },
    ]);
    readFileMock.mockResolvedValue(
      JSON.stringify({
        claudeAiOauth: {
          accessToken: "oauth-access-token",
        },
      }),
    );
    fetchResponseMock.mockResolvedValue(mockJsonResponse({ ok: true }));

    const diagnostics = await getAnthropicDiagnostics();
    expect(diagnostics.quotaSupported).toBe(false);
    expect(diagnostics.message).toContain("Unexpected Anthropic quota response shape");

    const quota = await queryAnthropicQuota();
    expect(quota?.success).toBe(false);
    if (quota && !quota.success) {
      expect(quota.error).toContain("Unexpected Anthropic quota response shape");
    }
  });

  it("falls back to plain auth status when --json is unsupported", async () => {
    setProcessPlatform("linux");
    mockExecSequence([
      { stdout: "Claude CLI version 1.2.3\n" },
      {
        code: 1,
        stderr: "unexpected argument '--json'",
      },
      {
        stdout: "Authenticated",
      },
    ]);
    readFileMock.mockRejectedValue(
      Object.assign(new Error("missing credentials"), {
        code: "ENOENT",
      }),
    );

    const diagnostics = await getAnthropicDiagnostics();

    expect(diagnostics.installed).toBe(true);
    expect(diagnostics.authStatus).toBe("authenticated");
    expect(diagnostics.quotaSupported).toBe(false);
    expect(diagnostics.quotaSource).toBe("none");
    expect(diagnostics.checkedCommands).toEqual([
      "claude --version",
      "claude auth status --json",
      "claude auth status",
    ]);
    expect(diagnostics.message).toContain(
      "Claude CLI auth detected, but quota was unavailable from the local CLI and OAuth credential sources.",
    );
    expect(diagnostics.message).toContain(join(".claude", ".credentials.json"));
    await expect(hasAnthropicCredentialsConfigured()).resolves.toBe(true);

    const quota = await queryAnthropicQuota();
    expect(quota?.success).toBe(false);
    if (quota && !quota.success) {
      expect(quota.error).toContain(
        "Claude CLI auth detected, but quota was unavailable from the local CLI and OAuth credential sources.",
      );
      expect(quota.error).toContain(join(".claude", ".credentials.json"));
    }
  });

  it("sanitizes unexpected auth probe output", async () => {
    mockExecSequence([
      { stdout: "claude 1.2.3\n" },
      {
        code: 1,
        stderr: "bad\u001b[31m-output",
      },
    ]);

    const diagnostics = await getAnthropicDiagnostics();
    expect(diagnostics.authStatus).toBe("unknown");
    expect(diagnostics.message).toContain("bad-output");
    expect(diagnostics.message).not.toContain("\u001b");
  });

  it("caches diagnostics until the test helper clears the cache", async () => {
    mockExecSequence([
      { stdout: "claude 1.2.3\n" },
      {
        stdout: JSON.stringify({
          authenticated: true,
          quota: {
            five_hour: { used_percentage: 10 },
            seven_day: { used_percentage: 20 },
          },
        }),
      },
      { stdout: "claude 1.2.3\n" },
      {
        stdout: JSON.stringify({
          authenticated: true,
          quota: {
            five_hour: { used_percentage: 30 },
            seven_day: { used_percentage: 40 },
          },
        }),
      },
    ]);

    const first = await getAnthropicDiagnostics();
    const second = await getAnthropicDiagnostics();
    expect(first.quota?.five_hour.percentRemaining).toBe(90);
    expect(second.quota?.five_hour.percentRemaining).toBe(90);
    expect(execFileMock).toHaveBeenCalledTimes(2);

    clearAnthropicDiagnosticsCacheForTests();

    const third = await getAnthropicDiagnostics();
    expect(third.quota?.five_hour.percentRemaining).toBe(70);
    expect(execFileMock).toHaveBeenCalledTimes(4);
  });

  it("caches fallback-backed diagnostics until the test helper clears the cache", async () => {
    setProcessPlatform("linux");
    mockExecSequence([
      { stdout: "claude 1.2.3\n" },
      {
        stdout: JSON.stringify({
          authenticated: true,
        }),
      },
      { stdout: "claude 1.2.3\n" },
      {
        stdout: JSON.stringify({
          authenticated: true,
        }),
      },
    ]);
    readFileMock
      .mockResolvedValueOnce(
        JSON.stringify({
          claudeAiOauth: { accessToken: "oauth-access-token-1" },
        }),
      )
      .mockResolvedValueOnce(
        JSON.stringify({
          claudeAiOauth: { accessToken: "oauth-access-token-2" },
        }),
      );
    fetchResponseMock
      .mockResolvedValueOnce(
        mockJsonResponse({
          usage: {
            five_hour: { used_percentage: 10 },
            seven_day: { used_percentage: 20 },
          },
        }),
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          usage: {
            five_hour: { used_percentage: 30 },
            seven_day: { used_percentage: 40 },
          },
        }),
      );

    const first = await getAnthropicDiagnostics();
    const second = await getAnthropicDiagnostics();
    expect(first.quota?.five_hour.percentRemaining).toBe(90);
    expect(second.quota?.five_hour.percentRemaining).toBe(90);
    expect(first.quotaSource).toBe("claude-credentials-oauth-api");
    expect(second.quotaSource).toBe("claude-credentials-oauth-api");
    expect(execFileMock).toHaveBeenCalledTimes(2);
    expect(readFileMock).toHaveBeenCalledTimes(1);
    expect(fetchWithTimeoutMock).toHaveBeenCalledTimes(1);

    clearAnthropicDiagnosticsCacheForTests();

    const third = await getAnthropicDiagnostics();
    expect(third.quota?.five_hour.percentRemaining).toBe(70);
    expect(third.quotaSource).toBe("claude-credentials-oauth-api");
    expect(execFileMock).toHaveBeenCalledTimes(4);
    expect(readFileMock).toHaveBeenCalledTimes(2);
    expect(fetchWithTimeoutMock).toHaveBeenCalledTimes(2);
  });

  it("returns a sanitized error result when the CLI probe throws unexpectedly", async () => {
    execFileMock.mockImplementation(() => {
      throw new Error("probe \u001b[31mboom");
    });

    const result = await queryAnthropicQuota();
    expect(result?.success).toBe(false);
    if (result && !result.success) {
      expect(result.error).toContain("Claude CLI probe failed");
      expect(result.error).toContain("probe boom");
      expect(result.error).not.toContain("\u001b");
    }
  });
});
