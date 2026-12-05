/**
 * Antigravity CLI quota: the numbers the `agy` CLI's own `usage` command reports.
 *
 * Google AGY quota normally comes from an OpenCode login and the companion plugin's OAuth
 * client. A user who signed in with the Antigravity CLI itself has that login in the CLI and not
 * in OpenCode, so there is nothing here to read. The CLI is then asked for its own numbers:
 * `agy usage --json` prints the same grouped weekly and five-hour buckets the quota API answers
 * with. The CLI's sign-in stays its own: this runs the CLI's own command, never reads its
 * credentials and never sends it a prompt.
 *
 * No shell is involved, so only a native `agy` program is run (not a `.cmd` or `.ps1` shim), and
 * the command's own error text is never shown: a local program can print anything into it.
 */

import { execFile } from "node:child_process";
import { tmpdir } from "node:os";

import type { ErrorFacts } from "../core/errors.js";
import { toAgyBuckets } from "./google-agy.js";
import { asRecord, finiteNumber, nonEmptyString } from "./json-guards.js";
import type {
  GoogleAgyQuotaBucket,
  GoogleAgyQuotaSummaryBucket,
  GoogleAgyQuotaSummaryResponse,
} from "./types.js";

export const AGY_CLI_COMMAND = "agy";
/** The CLI's own command, in its machine-readable form. */
export const AGY_CLI_USAGE_ARGS = ["usage", "--json"] as const;
const AGY_CLI_USAGE_COMMAND = "usage";
const AGY_CLI_SUCCESS_STATUS = "SUCCESS";
/** The CLI's own budget: a local program that has to start and answer, not a remote request. */
const AGY_CLI_TIMEOUT_MS = 10_000;
const AGY_CLI_OUTPUT_LIMIT_BYTES = 1024 * 1024;
const NOT_INSTALLED_CODE = "ENOENT";
const OUTPUT_LIMIT_CODE = "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
/** How the CLI reports a bucket with nothing used: the zero time, which is no reset at all. */
const NO_RESET_TIME_MS = 0;

const NOT_INSTALLED = `Antigravity CLI (\`${AGY_CLI_COMMAND}\`) is not installed or not on PATH.`;
const UNEXPECTED_OUTPUT = `Unexpected \`${AGY_CLI_COMMAND} ${AGY_CLI_USAGE_ARGS.join(" ")}\` output.`;

type CommandResult = {
  code: number | null;
  stdout: string;
  timedOut: boolean;
  /** Set when the command did not end with an exit code of its own. */
  spawnErrorCode?: string | number;
};

function runAgyCli(args: readonly string[], timeoutMs: number): Promise<CommandResult> {
  return new Promise((resolve) => {
    const child = execFile(
      AGY_CLI_COMMAND,
      [...args],
      {
        encoding: "utf8",
        timeout: timeoutMs,
        maxBuffer: AGY_CLI_OUTPUT_LIMIT_BYTES,
        // A folder of the session's project must never decide which program runs: on Windows a
        // bare command name is looked up in the working folder too.
        cwd: tmpdir(),
        // Without a console of its own (`opencode serve --service`), Windows shows one per child.
        windowsHide: true,
      },
      (error, stdout) => {
        if (!error) {
          resolve({ code: 0, stdout, timedOut: false });
          return;
        }
        const execError = error as Error & { code?: number | string; killed?: boolean };
        const overLimit = execError.code === OUTPUT_LIMIT_CODE;
        resolve({
          code: typeof execError.code === "number" ? execError.code : null,
          stdout,
          // A killed child is the timeout, unless the plugin stopped reading its output.
          timedOut:
            !overLimit &&
            (execError.code === "ETIMEDOUT" ||
              execError.killed === true ||
              execError.message.toLowerCase().includes("timed out")),
          ...(execError.code === undefined ? {} : { spawnErrorCode: execError.code }),
        });
      },
    );
    // The command asks nothing; a child that waits for an answer gets the end of its input
    // instead of the whole timeout.
    child.stdin?.end();
  });
}

/** One `command.data.groups[].buckets[]` item, as the quota API's summary spells it. */
function toSummaryBucket(bucket: unknown): GoogleAgyQuotaSummaryBucket {
  const record = asRecord(bucket);
  const bucketId = nonEmptyString(record?.id);
  const displayName = nonEmptyString(record?.name);
  const window = nonEmptyString(record?.window);
  const remainingFraction = finiteNumber(record?.remaining_fraction);
  const remaining = nonEmptyString(record?.remaining);
  const resetTime = nonEmptyString(record?.reset_time);
  const resetTimeMs = resetTime === undefined ? Number.NaN : Date.parse(resetTime);
  return {
    ...(bucketId ? { bucketId } : {}),
    ...(displayName ? { displayName } : {}),
    ...(window ? { window } : {}),
    ...(remainingFraction === undefined ? {} : { remainingFraction }),
    ...(remaining ? { remaining } : {}),
    ...(Number.isFinite(resetTimeMs) && resetTimeMs > NO_RESET_TIME_MS ? { resetTime } : {}),
  };
}

/** The CLI's `command.data` as the quota API's summary; undefined when it is not the usage answer. */
function toSummaryResponse(payload: unknown): GoogleAgyQuotaSummaryResponse | undefined {
  const root = asRecord(payload);
  const command = asRecord(root?.command);
  const data = asRecord(command?.data);
  if (
    root?.status !== AGY_CLI_SUCCESS_STATUS ||
    command?.name !== AGY_CLI_USAGE_COMMAND ||
    !data ||
    !Array.isArray(data.groups)
  ) {
    return undefined;
  }
  const description = nonEmptyString(data.description);
  return {
    groups: data.groups.map((group) => {
      const record = asRecord(group);
      const displayName = nonEmptyString(record?.name);
      const groupDescription = nonEmptyString(record?.description);
      return {
        ...(displayName ? { displayName } : {}),
        ...(groupDescription ? { description: groupDescription } : {}),
        buckets: (Array.isArray(record?.buckets) ? record.buckets : []).map(toSummaryBucket),
      };
    }),
    ...(description ? { description } : {}),
  };
}

export type AgyCliResult =
  | { success: true; buckets: GoogleAgyQuotaBucket[] }
  | { success: false; error: string; facts?: ErrorFacts };

/** The Antigravity CLI's own quota buckets, or why it has none. */
export async function queryAgyCliQuota(
  options: { requestTimeoutMs?: number } = {},
): Promise<AgyCliResult> {
  const result = await runAgyCli(
    AGY_CLI_USAGE_ARGS,
    options.requestTimeoutMs ?? AGY_CLI_TIMEOUT_MS,
  );
  if (result.spawnErrorCode === NOT_INSTALLED_CODE) {
    return { success: false, error: NOT_INSTALLED, facts: { code: "local_tool" } };
  }
  if (result.spawnErrorCode === OUTPUT_LIMIT_CODE) {
    return {
      success: false,
      error: "The Antigravity CLI printed more usage data than the plugin can read.",
      facts: { code: "bad_response" },
    };
  }
  if (result.timedOut) {
    return {
      success: false,
      error: "The Antigravity CLI did not answer in time.",
      facts: { code: "timeout" },
    };
  }
  if (result.code !== 0) {
    // The CLI's own words are not shown: they can name the account or repeat a token.
    const exit = result.code === null ? "" : ` (exit ${result.code})`;
    const hint = `Run \`${AGY_CLI_COMMAND} ${AGY_CLI_USAGE_COMMAND}\` in a terminal to see why.`;
    return {
      success: false,
      error: `The Antigravity CLI could not report usage${exit}. ${hint}`,
      facts: { code: "local_tool" },
    };
  }

  let payload: unknown;
  try {
    payload = JSON.parse(result.stdout);
  } catch {
    return {
      success: false,
      error: "The Antigravity CLI printed no usage data.",
      facts: { code: "bad_response" },
    };
  }
  const summary = toSummaryResponse(payload);
  if (!summary) {
    return { success: false, error: UNEXPECTED_OUTPUT, facts: { code: "bad_response" } };
  }
  try {
    return { success: true, buckets: toAgyBuckets(summary, { sourceKey: "google-agy" }) };
  } catch {
    return {
      success: false,
      error: "The Antigravity CLI reported no quota.",
      facts: { code: "no_data" },
    };
  }
}
