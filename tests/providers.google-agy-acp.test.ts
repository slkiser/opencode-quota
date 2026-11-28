/**
 * Google AGY (ACP) through a fake `agy` script (POSIX only) that prints the JSON of
 * `agy -p /usage --output-format json`. The real agy CLI and its login are never reached.
 */

import { chmodSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { googleAgyAcpProvider } from "../src/providers/google-agy-acp.js";
import { fetchRows, rowSummary, useProviderWorld } from "./helpers/provider-fetch.js";
import { createProviderAvailabilityContext } from "./helpers/provider-test-harness.js";

const POSIX = process.platform !== "win32";
const world = useProviderWorld();
const originalAgyPath = process.env.OPENCODE_AGY_PATH;

afterEach(() => {
  if (originalAgyPath === undefined) delete process.env.OPENCODE_AGY_PATH;
  else process.env.OPENCODE_AGY_PATH = originalAgyPath;
});

const USAGE = {
  conversation_id: "",
  status: "SUCCESS",
  response: "",
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini Models",
          buckets: [
            {
              id: "gemini-weekly",
              window: "weekly",
              remaining_fraction: 0.875,
              reset_time: "2026-12-04T05:21:26Z",
            },
            {
              id: "gemini-5h",
              window: "5h",
              remaining_fraction: 0.75,
              reset_time: "2026-11-28T15:56:13Z",
            },
          ],
        },
        {
          name: "Claude and GPT models",
          buckets: [
            {
              id: "3p-weekly",
              window: "weekly",
              remaining_fraction: 1,
              reset_time: "1970-01-01T00:00:00Z",
            },
            {
              id: "3p-5h",
              window: "5h",
              remaining_fraction: 1,
              reset_time: "1970-01-01T00:00:00Z",
            },
          ],
        },
      ],
    },
  },
};

/** A fake `agy` that prints `stdout` (and exits with `code`), logging its arguments. */
function fakeAgy(stdout: string, opts: { code?: number; sleep?: number } = {}) {
  const log = join(world.configDir, "agy-runs.log");
  world.writeConfigFile(
    "agy",
    [
      "#!/bin/sh",
      `echo "$*" >> '${log}'`,
      opts.sleep ? `sleep ${opts.sleep}` : "",
      "cat <<'JSON'",
      stdout,
      "JSON",
      `exit ${opts.code ?? 0}`,
      "",
    ].join("\n"),
  );
  const path = join(world.configDir, "agy");
  chmodSync(path, 0o755);
  process.env.OPENCODE_AGY_PATH = path;
  return { runs: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []) };
}

describe.runIf(POSIX)("google-agy-acp quota", () => {
  it("reports weekly and 5h rows for each family from agy /usage", async () => {
    const agy = fakeAgy(JSON.stringify(USAGE));
    const fetched = await fetchRows(googleAgyAcpProvider);

    expect(agy.runs()).toEqual(["-p /usage --output-format json"]);
    expect(fetched.rows.map((row) => row.method)).toEqual(Array(4).fill("local_cli"));
    expect(rowSummary(fetched.rows)).toEqual([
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
      ["google-agy-acp.claude_gpt.five_hour", "agy", "Claude/GPT 5h", "five_hour", 100, null],
    ]);
  });

  it("reports an error when agy is missing", async () => {
    process.env.OPENCODE_AGY_PATH = join(world.configDir, "no-agy");
    const fetched = await fetchRows(googleAgyAcpProvider);
    expect(fetched.rows).toEqual([]);
    expect(JSON.stringify(fetched)).toMatch(/agy CLI not found/);
  });

  it("reports an error when agy prints no JSON", async () => {
    fakeAgy("not json");
    const fetched = await fetchRows(googleAgyAcpProvider);
    expect(fetched.rows).toEqual([]);
    expect(JSON.stringify(fetched)).toMatch(/not JSON/);
  });

  it("reports an error when agy /usage does not succeed", async () => {
    fakeAgy(JSON.stringify({ status: "ERROR", response: "Not logged in" }), { code: 1 });
    const fetched = await fetchRows(googleAgyAcpProvider);
    expect(fetched.rows).toEqual([]);
    expect(JSON.stringify(fetched)).toMatch(/Not logged in/);
  });

  it("reports a timeout when agy hangs", async () => {
    fakeAgy(JSON.stringify(USAGE), { sleep: 5 });
    const fetched = await fetchRows(googleAgyAcpProvider, { requestTimeoutMs: 200 });
    expect(fetched.rows).toEqual([]);
    expect(JSON.stringify(fetched)).toMatch(/timed out/);
  });

  it("matches only google-agy-acp models", () => {
    expect(googleAgyAcpProvider.matchesCurrentModel?.("google-agy-acp/gemini-3.8-flash-high")).toBe(
      true,
    );
    expect(googleAgyAcpProvider.matchesCurrentModel?.("google-agy/gemini-3.8-flash-high")).toBe(
      false,
    );
  });

  it("is available only when the google-agy-acp provider is configured", async () => {
    const on = createProviderAvailabilityContext({ providerIds: ["google-agy-acp"] });
    const off = createProviderAvailabilityContext({ providerIds: ["google-agy"] });
    expect(await googleAgyAcpProvider.isAvailable(on)).toBe(true);
    expect(await googleAgyAcpProvider.isAvailable(off)).toBe(false);
  });
});
