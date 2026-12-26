import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, vi } from "vite-plus/test";

// Git hooks (for example the pre-push `pnpm verify`) export GIT_DIR, GIT_INDEX_FILE and similar
// variables. A git command run by a test would inherit them and write to the real repository
// instead of its temp folder, so no test process keeps any of them.
for (const key of Object.keys(process.env)) {
  if (key.startsWith("GIT_")) delete process.env[key];
}
process.env.GIT_CONFIG_NOSYSTEM = "1";

// The plugin reads and writes OpenCode's folders under the home folder and XDG folders, reads
// OpenCode's credential database, takes API keys from the environment and calls provider APIs.
// So every worker gets its own empty home folder, no OpenCode or credential variables, and a
// fetch that only reaches loopback servers.
//
// Under Vitest worker threads, changes to `process.env` never reach the native `os.homedir()`,
// which would still answer with the real home folder. So `homedir()` is replaced here by a
// function that reads the test's own `process.env`, in every pool.
const HOME = Symbol.for("@slkiser/opencode-quota/test-home");
const NATIVE_FETCH = Symbol.for("@slkiser/opencode-quota/test-native-fetch");
const PRICING_RESETS = Symbol.for("@slkiser/opencode-quota/test-pricing-reset");
const worker = globalThis as typeof globalThis & {
  [HOME]?: string;
  [NATIVE_FETCH]?: typeof fetch;
  [PRICING_RESETS]?: Set<() => void>;
};

// Setup runs before each file, even when several files share one worker.
if (!worker[HOME]) {
  const home = mkdtempSync(join(tmpdir(), "opencode-quota-test-home-"));
  worker[HOME] = home;
  process.once("exit", () => rmSync(home, { recursive: true, force: true }));
  // Vitest stops forked workers with SIGTERM, which otherwise bypasses the exit event.
  if (process.send) process.once("SIGTERM", () => process.exit());
}
const testHome = worker[HOME];
process.env.HOME = testHome;
process.env.USERPROFILE = testHome;
process.env.XDG_CONFIG_HOME = join(testHome, ".config");
process.env.XDG_DATA_HOME = join(testHome, ".local", "share");
process.env.XDG_STATE_HOME = join(testHome, ".local", "state");
process.env.XDG_CACHE_HOME = join(testHome, ".cache");
process.env.APPDATA = join(testHome, "AppData", "Roaming");
process.env.LOCALAPPDATA = join(testHome, "AppData", "Local");

vi.mock("node:os", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:os")>();
  const homedir = () => process.env.HOME || process.env.USERPROFILE || testHome;
  return { ...actual, default: { ...actual, homedir }, homedir };
});

const CREDENTIAL_ENV_SUFFIXES = ["_KEY", "_TOKEN", "_SECRET", "_COOKIE", "_PASSWORD"];
const CREDENTIAL_ENV_NAMES = [
  "CLAUDE_CONFIG_DIR",
  "CLAUDE_SECURESTORAGE_CONFIG_DIR",
  "CURSOR_ACP_HOME_DIR",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "GOOGLE_CLOUD_PROJECT",
  "GOOGLE_CLOUD_PROJECT_ID",
  // The OpenAI provider falls back to the Codex CLI's own sign-in; a developer's real one must
  // not change what the tests see.
  "CODEX_HOME",
];
for (const key of Object.keys(process.env)) {
  const upperKey = key.toUpperCase();
  if (
    upperKey.startsWith("OPENCODE_") ||
    CREDENTIAL_ENV_NAMES.includes(upperKey) ||
    CREDENTIAL_ENV_SUFFIXES.some((suffix) => upperKey.endsWith(suffix))
  ) {
    delete process.env[key];
  }
}

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "::1", "[::1]", "localhost"]);
const unguardedFetch = (worker[NATIVE_FETCH] ??= globalThis.fetch);

function requestUrl(input: Parameters<typeof fetch>[0]): URL {
  if (input instanceof URL) return input;
  if (typeof input === "string") return new URL(input);
  return new URL(input.url);
}

// Assigned directly (not vi.stubGlobal), so `vi.unstubAllGlobals()` restores this guard.
globalThis.fetch = async (input, init) => {
  const url = requestUrl(input);
  if (!LOOPBACK_HOSTNAMES.has(url.hostname)) {
    throw new Error(
      `Tests may not reach the network: blocked fetch to ${url.hostname}. Stub fetch or use a loopback server.`,
    );
  }
  return unguardedFetch(input, init);
};

afterEach(() => {
  for (const resetPricing of worker[PRICING_RESETS] ?? []) resetPricing();

  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
