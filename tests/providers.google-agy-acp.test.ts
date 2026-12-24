import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";
import { envWithCaseInsensitiveOverride } from "../src/lib/quota-cli.js";
import { googleAgyAcpProvider as provider } from "../src/providers/google-agy-acp.js";
import { googleAgyProvider } from "../src/providers/google-agy.js";
import { fetchRows, rowSummary, useProviderWorld } from "./helpers/provider-fetch.js";
import { createProviderAvailabilityContext } from "./helpers/provider-test-harness.js";

const world = useProviderWorld();
const context = (...providerIds: string[]) => createProviderAvailabilityContext({ providerIds });

it("only discovers the CLI automatically for the ACP provider", async () => {
  expect(await provider.isAvailable(context("google-agy-acp"))).toBe(true);
  expect(await provider.isAvailable(context("antigravity-acp"))).toBe(true);
  expect(
    await provider.isAvailable(
      createProviderAvailabilityContext({
        configOverrides: { currentProviderID: "antigravity-acp" },
      }),
    ),
  ).toBe(true);
  process.env.OPENCODE_AGY_PATH = join(world.root, "agy");
  expect(await provider.isAvailable(context("agy", "google-agy"))).toBe(false);
  expect(provider.matchesCurrentModel?.("google-agy-acp/gemini")).toBe(true);
  expect(provider.matchesCurrentModel?.("antigravity-acp/gemini")).toBe(true);
  expect(provider.matchesCurrentModel?.("google-agy/gemini")).toBe(false);
  expect(provider.matchesCurrentModel?.("agy/gemini")).toBe(false);
});

it("allows standalone opt-in only when legacy OAuth is unavailable", async () => {
  process.env.OPENCODE_QUOTA_AGY_CLI = "1";
  const oauth = vi.spyOn(googleAgyProvider, "isAvailable");
  try {
    oauth.mockResolvedValue(false);
    expect(await provider.isAvailable(context())).toBe(true);
    oauth.mockResolvedValue(true);
    expect(await provider.isAvailable(context())).toBe(false);
    expect(await provider.isAvailable(context("google-agy-acp"))).toBe(true);
  } finally {
    oauth.mockRestore();
  }
});

// agy -p /usage --output-format json, from @anthonyhaussman's PR #555.
const usage = JSON.stringify({
  status: "SUCCESS",
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini Models",
          buckets: [
            { window: "weekly", remaining_fraction: 0.875, reset_time: "2026-12-04T05:21:26Z" },
            { window: "5h", remaining_fraction: 0.75, reset_time: "2026-11-28T15:56:13Z" },
          ],
        },
        {
          name: "Claude and GPT models",
          buckets: [
            { window: "weekly", remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" },
            { window: "5h", remaining_fraction: 0, reset_time: "1970-01-01T00:00:00Z" },
          ],
        },
      ],
    },
  },
});

function shim(script: string) {
  const log = join(world.root, "invocation");
  const name = "private folder/agy";
  world.writeConfigFile(
    name,
    `#!/bin/sh
printf '%s\\n' "$@" > "${log}"
${script}
`,
  );
  const file = join(world.configDir, name);
  chmodSync(file, 0o755);
  process.env.OPENCODE_AGY_PATH = file;
  return { file, log };
}

it("deduplicates case-variant env keys when setting AGY_CLI_DISABLE_AUTO_UPDATE", () => {
  const parent: NodeJS.ProcessEnv = {
    KEEP: "1",
    agy_cli_disable_auto_update: "false",
    Agy_Cli_Disable_Auto_Update: "0",
    AGY_CLI_DISABLE_AUTO_UPDATE: "TRUE",
  };
  const next = envWithCaseInsensitiveOverride(parent, "AGY_CLI_DISABLE_AUTO_UPDATE", "true");
  expect(next).toEqual({
    KEEP: "1",
    AGY_CLI_DISABLE_AUTO_UPDATE: "true",
  });
  expect(parent.agy_cli_disable_auto_update).toBe("false");
});

describe.runIf(process.platform !== "win32")("local agy process", () => {
  it("uses usage --json first and shows both families without epoch resets", async () => {
    const { log } = shim(`echo '${usage}'`);
    const result = await fetchRows(provider);
    expect(readFileSync(log, "utf8").trim().split("\n")).toEqual(["usage", "--json"]);
    expect(result.rows.map((row) => row.method)).toEqual(Array(4).fill("local_cli"));
    expect(rowSummary(result.rows)).toEqual([
      [
        "google-agy-acp.gemini.weekly",
        "agy",
        "Gemini Weekly",
        "week",
        87.5,
        "2026-12-04T05:21:26Z",
      ],
      [
        "google-agy-acp.gemini.five_hour",
        "agy",
        "Gemini 5h",
        "five_hour",
        75,
        "2026-11-28T15:56:13Z",
      ],
      ["google-agy-acp.claude_gpt.weekly", "agy", "Claude/GPT Weekly", "week", 100, null],
      ["google-agy-acp.claude_gpt.five_hour", "agy", "Claude/GPT 5h", "five_hour", 0, null],
    ]);
  });

  it.each(["error: unknown command 'usage'", 'Error: unexpected argument "usage".'])(
    "falls back to -p /usage --output-format json on older agy (%s)",
    async (errorLine) => {
      const { log } = shim(`if [ "$1" = "usage" ]; then
  cat >&2 <<'EOF'
${errorLine}
EOF
  exit 2
fi
echo '${usage}'`);
      const result = await fetchRows(provider);
      expect(readFileSync(log, "utf8").trim().split("\n")).toEqual([
        "-p",
        "/usage",
        "--output-format",
        "json",
      ]);
      expect(result.rows).toHaveLength(4);
    },
  );

  it("reports login_expired fast when signed out without running the legacy command", async () => {
    const { log } = shim(`echo "Please sign in to view account usage (private-user)" >&2
exit 1`);
    const result = await fetchRows(provider);
    expect(readFileSync(log, "utf8").trim().split("\n")).toEqual(["usage", "--json"]);
    expect(result.rows).toEqual([]);
    expect(result.error?.code).toBe("login_expired");
    expect(result.error?.detail).toContain("agy login");
    expect(JSON.stringify(result)).not.toContain("private-user");
  });

  it("finds an installed agy on PATH outside the project", async () => {
    shim(`echo '${usage}'`);
    delete process.env.OPENCODE_AGY_PATH;
    process.env.PATH = join(world.configDir, "private folder");
    expect((await fetchRows(provider)).rows).toHaveLength(4);
  });

  it("refuses project executables, links into the project, relative and missing overrides", async () => {
    const { file, log } = shim("exit 0");
    const outside = join(world.root, "bin");
    mkdirSync(outside);
    symlinkSync(file, join(outside, "agy"));
    const ctx = { ...context("google-agy-acp"), workspaceRoot: world.configDir };
    process.env.PATH = [".", join(world.configDir, "private folder"), outside].join(":");
    for (const path of ["", file, "./agy", join(world.root, "private-missing")]) {
      process.env.OPENCODE_AGY_PATH = path;
      const result = await provider.fetch(ctx);
      expect(result.accounts[0]?.errors[0]?.message).toMatch(/not found/);
      expect(JSON.stringify(result)).not.toContain("private");
    }
    expect(existsSync(log)).toBe(false);
  });

  it.each([
    ["echo private-data", "bad_response"],
    [
      'echo \'{"status":"SUCCESS","command":{"data":{"groups":[null,{"buckets":true}]}}}\'',
      "no_data",
    ],
    ['echo \'{"status":"ERROR","response":"private-data"}\'', "local_tool"],
    [`echo '${usage}'; echo private-data >&2; exit 1`, "local_tool"],
    ["head -c 1100000 /dev/zero", "bad_response"],
    ["head -c 1100000 /dev/zero >&2", "bad_response"],
  ])("rejects unsafe output without exposing CLI text (%#)", async (script, code) => {
    shim(script);
    const result = await fetchRows(provider);
    expect(result.rows).toEqual([]);
    expect(result.error?.code).toBe(code);
    expect(JSON.stringify(result)).not.toContain("private");
  });

  it("passes AGY_CLI_DISABLE_AUTO_UPDATE=true and deduplicates case variants for the child", async () => {
    const envLog = join(world.root, "agy-env");
    process.env.agy_cli_disable_auto_update = "false";
    process.env.Agy_Cli_Disable_Auto_Update = "0";
    process.env.AGY_CLI_DISABLE_AUTO_UPDATE = "false";
    shim(`env | grep -i '^agy_cli_disable_auto_update=' > "${envLog}"
echo '${usage}'`);
    const result = await fetchRows(provider);
    expect(result.rows).toHaveLength(4);
    expect(readFileSync(envLog, "utf8").trim().split("\n")).toEqual([
      "AGY_CLI_DISABLE_AUTO_UPDATE=true",
    ]);
  });

  it("stops an unresponsive process group on timeout when requestTimeoutMs is configured", async () => {
    shim("trap '' TERM; sleep 20 & wait");
    const start = Date.now();
    const result = await fetchRows(provider, {
      requestTimeoutMs: 150,
      requestTimeoutMsConfigured: true,
    });
    expect(result.error?.code).toBe("timeout");
    expect(Date.now() - start).toBeLessThan(5000);
  });

  it("uses the 15 s default timeout when requestTimeoutMs is not configured", async () => {
    shim(`sleep 0.25
echo '${usage}'`);
    const result = await fetchRows(provider, { requestTimeoutMs: 100 });
    expect(result.error).toBeUndefined();
    expect(result.rows).toHaveLength(4);
  });
});
