/**
 * The Antigravity CLI quota source against a real `agy` program on PATH: the process is started
 * the way the plugin starts it (no shell, the temporary folder as the working folder), its
 * arguments are the plugin's own, and a machine without the CLI says so.
 */

import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { queryAgyCliQuota } from "../src/lib/agy-cli.js";

const POSIX_HOST = process.platform !== "win32";

/** The folder a fake `agy` and the files it writes live in. */
const root = mkdtempSync(join(tmpdir(), "opencode-quota-agy-cli-"));
const binDir = join(root, "bin");
const argvFile = join(root, "argv");
const cwdFile = join(root, "cwd");
const originalPath = process.env.PATH ?? "";

/** A fake `agy` that answers `usage --json` with `output` and records how it was started. */
function writeFakeAgy(output: string): void {
  mkdirSync(binDir, { recursive: true });
  const program = join(binDir, "agy");
  writeFileSync(
    program,
    [
      "#!/bin/sh",
      `printf '%s' "$*" > ${JSON.stringify(argvFile)}`,
      `pwd > ${JSON.stringify(cwdFile)}`,
      'if [ "$1" != "usage" ]; then exit 1; fi',
      // Only shell built-ins: the folder on PATH holds this program and nothing else.
      `printf '%s' ${JSON.stringify(output)}`,
      "",
    ].join("\n"),
  );
  chmodSync(program, 0o755);
}

const USAGE_OUTPUT = JSON.stringify({
  status: "SUCCESS",
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini Models",
          buckets: [
            { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.5 },
            { id: "gemini-5h", window: "5h", remaining_fraction: 0.25 },
          ],
        },
      ],
    },
  },
});

beforeEach(() => {
  rmSync(binDir, { recursive: true, force: true });
  rmSync(argvFile, { force: true });
  rmSync(cwdFile, { force: true });
});

afterEach(() => {
  process.env.PATH = originalPath;
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe.runIf(POSIX_HOST)("the Antigravity CLI quota source with a real program", () => {
  it("reads the buckets of `agy usage --json`", async () => {
    writeFakeAgy(USAGE_OUTPUT);
    process.env.PATH = binDir;

    const result = await queryAgyCliQuota();

    expect(result).toEqual({
      success: true,
      buckets: [
        expect.objectContaining({
          family: "Gemini Models",
          window: "weekly",
          percentRemaining: 50,
        }),
        expect.objectContaining({
          family: "Gemini Models",
          window: "five_hour",
          percentRemaining: 25,
        }),
      ],
    });
    expect(readFileSync(argvFile, "utf8")).toBe("usage --json");
    // The session's project folder never decides which program runs.
    expect(realpathSync(readFileSync(cwdFile, "utf8").trim())).toBe(realpathSync(tmpdir()));
  });

  it("says so on a machine without the CLI", async () => {
    process.env.PATH = join(root, "empty");

    const result = await queryAgyCliQuota();

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error).toMatch(/is not installed or not on PATH/);
    expect(result.facts).toEqual({ code: "local_tool" });
  });
});
