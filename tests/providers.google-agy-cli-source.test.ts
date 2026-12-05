/**
 * The Google AGY provider's optional Antigravity CLI quota source.
 *
 * A user who signed in with the Antigravity CLI has that login in the CLI and not in OpenCode, so
 * the CLI is asked for its own numbers with `agy usage --json`. It is opt-in, it is a separate
 * account, and the CLI's sign-in stays its own: only the CLI's own command is run.
 */

import { execFile } from "node:child_process";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { agyCompanion } from "../src/lib/google-companion-credentials.js";
import { getOpencodeRuntimeDirs } from "../src/lib/opencode-runtime-paths.js";
import { __resetResolvedAuthIdentityForTests } from "../src/lib/resolved-auth-identity.js";
import { googleAgyProvider } from "../src/providers/google-agy.js";
import { NO_PROJECT_DIRECTORY } from "./helpers/opencode-folders.js";
import { fakeHttp, fetchRows, useProviderWorld } from "./helpers/provider-fetch.js";
import { createProviderAvailabilityContext } from "./helpers/provider-test-harness.js";

vi.mock("node:child_process", () => ({ execFile: vi.fn() }));

const world = useProviderWorld();
const execFileMock = vi.mocked(execFile);
const stdinEnd = vi.fn();

const COMPANION_PACKAGE = "@anthonyhaussman/opencode-agy-auth";

type CliReply = {
  stdout?: string;
  stderr?: string;
  error?: Error & { code?: number | string; killed?: boolean };
};

/** Answers every `agy` run from `reply(args)`. */
function fakeCli(reply: (args: readonly string[]) => CliReply): void {
  execFileMock.mockImplementation(((_file, args, _options, callback) => {
    const answer = reply(args ?? []);
    callback(answer.error ?? null, answer.stdout ?? "", answer.stderr ?? "");
    return { stdin: { end: stdinEnd } } as never;
  }) as never);
}

/** The command as it failed: its exit code, or a code of the process itself. */
function failedCommand(code: number | string, extra: { killed?: boolean } = {}): CliReply["error"] {
  return Object.assign(new Error(`Command failed: agy (${String(code)})`), { code, ...extra });
}

/** What `agy usage --json` prints: the CLI's envelope around the quota summary. */
function usageOutput(): string {
  return JSON.stringify({
    conversation_id: "",
    status: "SUCCESS",
    response: "Gemini Models\tWeekly Limit Remaining\t10%\t2026-12-10T14:14:49Z\n",
    duration_seconds: 0,
    num_turns: 0,
    usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 },
    command: {
      name: "usage",
      data: {
        description: "Within each group, models share a weekly limit and a 5-hour limit.",
        groups: [
          {
            name: "Gemini Models",
            description: "Models within this group: Gemini 4 Neon",
            buckets: [
              {
                id: "gemini-weekly",
                name: "Weekly Limit Remaining",
                description: "You have used some of your weekly limit.",
                window: "weekly",
                remaining_fraction: 0.10403553396463394,
                reset_time: "2026-12-10T14:14:49Z",
              },
              {
                id: "gemini-5h",
                name: "Five Hour Limit Remaining",
                window: "5h",
                remaining_fraction: 0.8934102654457092,
                reset_time: "2026-12-05T09:56:14Z",
              },
            ],
          },
          {
            name: "Claude and GPT models",
            description: "Models within this group: Claude Opus 5.5",
            buckets: [
              {
                id: "3p-weekly",
                name: "Weekly Limit Remaining",
                window: "weekly",
                remaining_fraction: 1,
                reset_time: "1970-01-01T00:00:00Z",
              },
              {
                id: "3p-5h",
                name: "Five Hour Limit Remaining",
                window: "5h",
                remaining_fraction: 1,
                reset_time: "1970-01-01T00:00:00Z",
              },
            ],
          },
        ],
      },
    },
  });
}

/** One OpenCode `google-agy` login whose own access token is still valid. */
function storeAgyLogin(): void {
  world.storeLogins([
    {
      id: "cred_google-agy",
      integrationId: "google-agy",
      active: 1,
      updated: 1,
      value: {
        type: "oauth",
        refresh: "agy-refresh-token|agy-project",
        access: "agy-access-token",
        expires: Date.now() + 60 * 60_000,
      },
    },
  ]);
}

/** The companion plugin in OpenCode's package cache, with its OAuth client. */
function installCompanion(): void {
  world.writeCacheFile(
    `node_modules/${COMPANION_PACKAGE}/src/constants.ts`,
    'export const AGY_CLIENT_ID = "client-id";\nexport const AGY_CLIENT_SECRET = "client-secret";\n',
  );
  agyCompanion.clearCacheForTests();
}

/** The cache identity the provider claims for the given settings. */
function resolveIdentity(googleAgyCliSource: boolean): Promise<string | null> {
  const policy = googleAgyProvider.cachePolicy;
  if (policy?.kind !== "resolved-auth") throw new Error("expected a resolved-auth policy");
  return policy.resolveIdentity(
    { locationDirectory: NO_PROJECT_DIRECTORY, config: { googleAgyCliSource } } as never,
    {},
  );
}

beforeEach(() => {
  execFileMock.mockReset();
  stdinEnd.mockReset();
});

afterEach(() => {
  rmSync(join(getOpencodeRuntimeDirs().cacheDir, "node_modules", COMPANION_PACKAGE), {
    recursive: true,
    force: true,
  });
  agyCompanion.clearCacheForTests();
  __resetResolvedAuthIdentityForTests();
  vi.unstubAllGlobals();
});

describe("the Antigravity CLI quota source", () => {
  it("is off unless the settings ask for it", async () => {
    fakeCli(() => ({ stdout: usageOutput() }));

    const fetched = await fetchRows(googleAgyProvider);

    expect(execFileMock).not.toHaveBeenCalled();
    expect(fetched.rows).toEqual([]);
    expect(fetched.error?.code).toBe("not_configured");
  });

  it("reports the Antigravity CLI's quota as its own account", async () => {
    fakeCli(() => ({ stdout: usageOutput() }));

    const fetched = await fetchRows(googleAgyProvider, { googleAgyCliSource: true });

    // The CLI's numbers are their own account, never an OpenCode login's.
    expect(
      fetched.rows.map((row) => [row.id, row.account, row.percentRemaining, row.method]),
    ).toEqual([
      ["google-agy.gemini.weekly", "Antigravity CLI", 10, "local_cli"],
      ["google-agy.gemini.five_hour", "Antigravity CLI", 89, "local_cli"],
      ["google-agy.claude_gpt.weekly", "Antigravity CLI", 100, "local_cli"],
      ["google-agy.claude_gpt.five_hour", "Antigravity CLI", 100, "local_cli"],
    ]);
    // The zero time a bucket with nothing used carries is no reset at all.
    expect(fetched.rows.map((row) => row.resetsAt)).toEqual([
      "2026-12-10T14:14:49.000Z",
      "2026-12-05T09:56:14.000Z",
      undefined,
      undefined,
    ]);
    expect(fetched.error).toBeUndefined();
  });

  it("runs only the CLI's own command, with no shell and no input", async () => {
    fakeCli(() => ({ stdout: usageOutput() }));

    await fetchRows(googleAgyProvider, { googleAgyCliSource: true });

    expect(execFileMock.mock.calls.map(([file, args]) => [file, args])).toEqual([
      ["agy", ["usage", "--json"]],
    ]);
    const [, , options] = execFileMock.mock.calls[0] ?? [];
    expect(options).toMatchObject({ timeout: 10_000, windowsHide: true, cwd: tmpdir() });
    expect(options).not.toHaveProperty("shell");
    // A command that waits for an answer gets the end of its input, not the whole timeout.
    expect(stdinEnd).toHaveBeenCalledTimes(1);
  });

  it("waits as long as the settings ask it to", async () => {
    fakeCli(() => ({ stdout: usageOutput() }));

    await fetchRows(googleAgyProvider, {
      googleAgyCliSource: true,
      requestTimeoutMsConfigured: true,
    });

    expect(execFileMock.mock.calls[0]?.[2]).toMatchObject({ timeout: 5_000 });
  });

  it("says so when the CLI is not installed", async () => {
    fakeCli(() => ({ error: failedCommand("ENOENT") }));

    const fetched = await fetchRows(googleAgyProvider, { googleAgyCliSource: true });

    expect(fetched.rows).toEqual([]);
    expect(fetched.error?.code).toBe("local_tool");
    expect(fetched.error?.detail).toMatch(/is not installed or not on PATH/);
  });

  it("says so, without the CLI's own words, when the CLI fails", async () => {
    fakeCli(() => ({
      error: failedCommand(1),
      stderr: "Error for user@example.com: Bearer abc.def.ghi\nsecond line\n",
    }));

    const fetched = await fetchRows(googleAgyProvider, { googleAgyCliSource: true });

    expect(fetched.rows).toEqual([]);
    expect(fetched.error?.code).toBe("local_tool");
    expect(fetched.error?.detail).toContain("could not report usage (exit 1)");
    expect(fetched.error?.detail).toContain("Run `agy usage` in a terminal");
    // Nothing the local program printed reaches the screen.
    for (const word of ["user@example.com", "abc.def.ghi", "second line", "Error for"]) {
      expect(fetched.error?.detail).not.toContain(word);
    }
  });

  it("says so when the CLI does not answer in time", async () => {
    fakeCli(() => ({ error: failedCommand("ETIMEDOUT", { killed: true }) }));

    const fetched = await fetchRows(googleAgyProvider, { googleAgyCliSource: true });

    expect(fetched.error?.code).toBe("timeout");
    expect(fetched.error?.detail).toMatch(/did not answer in time/);
  });

  it("says so when the CLI prints more than the plugin reads", async () => {
    fakeCli(() => ({
      error: failedCommand("ERR_CHILD_PROCESS_STDIO_MAXBUFFER", { killed: true }),
      stdout: "{".repeat(10),
    }));

    const fetched = await fetchRows(googleAgyProvider, { googleAgyCliSource: true });

    expect(fetched.error?.code).toBe("bad_response");
    expect(fetched.error?.detail).toMatch(/more usage data than the plugin can read/);
  });

  it("says so when the CLI prints no usage data", async () => {
    fakeCli(() => ({ stdout: "not json" }));

    const fetched = await fetchRows(googleAgyProvider, { googleAgyCliSource: true });

    expect(fetched.error?.code).toBe("bad_response");
    expect(fetched.error?.detail).toMatch(/printed no usage data/);
  });

  it.each([
    ["a failed status", { status: "ERROR", command: { name: "usage", data: { groups: [] } } }],
    ["another command", { status: "SUCCESS", command: { name: "models", data: { groups: [] } } }],
  ])("says so when the CLI answers with %s", async (_case, envelope) => {
    fakeCli(() => ({ stdout: JSON.stringify(envelope) }));

    const fetched = await fetchRows(googleAgyProvider, { googleAgyCliSource: true });

    expect(fetched.error?.code).toBe("bad_response");
    expect(fetched.error?.detail).toMatch(/Unexpected `agy usage --json` output/);
  });

  it("says so when the CLI reports no quota", async () => {
    fakeCli(() => ({
      stdout: JSON.stringify({
        status: "SUCCESS",
        command: { name: "usage", data: { groups: [] } },
      }),
    }));

    const fetched = await fetchRows(googleAgyProvider, { googleAgyCliSource: true });

    expect(fetched.error?.code).toBe("no_data");
    expect(fetched.error?.detail).toMatch(/reported no quota/);
  });

  it("keeps only the buckets that carry a usable number", async () => {
    fakeCli(() => ({
      stdout: JSON.stringify({
        status: "SUCCESS",
        command: {
          name: "usage",
          data: {
            groups: [
              {
                name: "Gemini Models",
                buckets: [
                  { id: "gemini-weekly", window: "weekly", remaining_fraction: 1.4 },
                  { id: "gemini-5h", window: "5h", remaining_fraction: 0.5, disabled: true },
                  { id: "gemini-5h", window: "5h", remaining_fraction: "0.5" },
                  { id: "gemini-5h", window: "5h", remaining_fraction: 0.25 },
                  { id: "gemini-hourly", window: "hour", remaining_fraction: 0.5 },
                ],
              },
            ],
          },
        },
      }),
    }));

    const fetched = await fetchRows(googleAgyProvider, { googleAgyCliSource: true });

    expect(fetched.rows.map((row) => [row.id, row.percentRemaining])).toEqual([
      ["google-agy.gemini.weekly", 100],
      ["google-agy.gemini.five_hour", 25],
    ]);
  });

  it("keeps an OpenCode login's own quota when it has one", async () => {
    storeAgyLogin();
    installCompanion();
    fakeCli(() => ({ stdout: usageOutput() }));
    const http = fakeHttp(() => ({
      groups: [
        {
          displayName: "Gemini Models",
          buckets: [
            {
              bucketId: "gemini-weekly",
              window: "WEEKLY",
              remainingFraction: 0.5,
              resetTime: "2026-12-10T00:00:00Z",
            },
          ],
        },
      ],
    }));

    const fetched = await fetchRows(googleAgyProvider, { googleAgyCliSource: true });

    // The login already reports a number, so the CLI's is not asked for.
    expect(http).toHaveBeenCalledTimes(1);
    expect(execFileMock).not.toHaveBeenCalled();
    expect(fetched.rows.map((row) => [row.id, row.account, row.method])).toEqual([
      ["google-agy.gemini.weekly", undefined, "remote_api"],
    ]);
  });

  it("asks the CLI when an OpenCode login's own check fails", async () => {
    storeAgyLogin();
    fakeCli(() => ({ stdout: usageOutput() }));

    const fetched = await fetchRows(googleAgyProvider, { googleAgyCliSource: true });

    // The login has no companion plugin to sign in with, so it reports an error and no number.
    expect(execFileMock).toHaveBeenCalledTimes(1);
    expect(fetched.error?.detail).toMatch(/opencode-agy-auth/);
    expect(fetched.rows.map((row) => [row.id, row.account])).toEqual([
      ["google-agy.gemini.weekly", "Antigravity CLI"],
      ["google-agy.gemini.five_hour", "Antigravity CLI"],
      ["google-agy.claude_gpt.weekly", "Antigravity CLI"],
      ["google-agy.claude_gpt.five_hour", "Antigravity CLI"],
    ]);
  });
});

describe("the Antigravity CLI source's identity", () => {
  it("claims none while the source is on, with or without a login", async () => {
    storeAgyLogin();
    installCompanion();

    // The CLI reports no account, so its rows must not be saved as some account's.
    expect(await resolveIdentity(true)).toBeNull();
  });

  it("claims the OpenCode logins' own identity while the source is off", async () => {
    storeAgyLogin();
    installCompanion();

    const identity = await resolveIdentity(false);

    expect(identity).toEqual(expect.any(String));
    expect(await resolveIdentity(false)).toBe(identity);
  });
});

describe("the Antigravity CLI source's availability", () => {
  it("does not make Google AGY available on its own", async () => {
    fakeCli(() => ({ stdout: usageOutput() }));

    const ctx = createProviderAvailabilityContext({ providerIds: [] });

    expect(await googleAgyProvider.isAvailable(ctx)).toBe(false);
    expect(execFileMock).not.toHaveBeenCalled();
  });

  it("makes Google AGY available when the source is on, so a CLI with nothing to say says so", async () => {
    fakeCli(() => ({ error: failedCommand("ENOENT") }));

    const ctx = createProviderAvailabilityContext({
      providerIds: [],
      configOverrides: { googleAgyCliSource: true },
    });

    expect(await googleAgyProvider.isAvailable(ctx)).toBe(true);
    expect(execFileMock).not.toHaveBeenCalled();
  });
});
