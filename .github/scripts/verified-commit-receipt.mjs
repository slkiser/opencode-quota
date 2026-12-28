import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const ttl = 24 * 60 * 60 * 1000;

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function receiptPath() {
  return join(git("rev-parse", "--absolute-git-dir"), "opencode-quota-verified.json");
}

function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

function scriptsHash() {
  const files = readdirSync(".github/scripts", { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => {
      if (!entry.isFile()) throw new Error("Unexpected script file type");
      return join(entry.parentPath, entry.name);
    })
    .sort();
  return sha256(JSON.stringify(files.map((file) => [file, sha256(readFileSync(file))])));
}

function cleanFingerprint() {
  if (git("status", "--porcelain", "--untracked-files=no")) return;
  const [commit, tree] = git("rev-parse", "HEAD", "HEAD^{tree}").split("\n");
  return {
    commit,
    tree,
    lockfile: sha256(readFileSync("pnpm-lock.yaml")),
    packageScripts: sha256(
      JSON.stringify(JSON.parse(readFileSync("package.json", "utf8")).scripts),
    ),
    scripts: scriptsHash(),
    node: process.version,
    platform: process.platform,
    arch: process.arch,
  };
}

function pushesOnlyHead(input, commit) {
  const zero = "0".repeat(commit.length);
  let sawHead = false;
  for (const line of input.trim().split(/\r?\n/)) {
    const fields = line.split(/\s+/);
    if (fields.length !== 4) return false;
    const [local, sha, remote, old] = fields;
    if (!remote.startsWith("refs/") || old.length !== commit.length || !/^[a-f0-9]+$/.test(old))
      return false;
    if (local === "(delete)" && sha === zero) continue;
    if (local === "(delete)" || sha !== commit) return false;
    sawHead = true;
  }
  return sawHead;
}

function verifiedPush() {
  const input = readFileSync(0, "utf8");
  if (process.env.OPENCODE_QUOTA_FORCE_VERIFY) return false;
  const fingerprint = cleanFingerprint();
  if (!fingerprint || !pushesOnlyHead(input, fingerprint.commit)) return false;
  const receipt = JSON.parse(readFileSync(receiptPath(), "utf8"));
  const age = Date.now() - receipt.timestamp;
  return (
    Number.isSafeInteger(receipt.timestamp) &&
    age >= 0 &&
    age < ttl &&
    isDeepStrictEqual(receipt.fingerprint, fingerprint)
  );
}

// Cache failures must never replace the gate or turn a successful gate into a failure.
function verify(command) {
  let before;
  try {
    rmSync(receiptPath(), { force: true });
    before = cleanFingerprint();
  } catch {
    console.warn("Verification receipt unavailable.");
  }

  const result = spawnSync(command, { shell: true, stdio: "inherit" });
  if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
    return;
  }
  if (!before) return;
  try {
    if (!isDeepStrictEqual(before, cleanFingerprint())) return;
    const path = receiptPath();
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify({ fingerprint: before, timestamp: Date.now() }), {
      mode: 0o600,
    });
    renameSync(temporary, path);
  } catch {
    console.warn("Could not record verification receipt.");
  }
}

switch (process.argv[2]) {
  case "verify":
    verify("pnpm run verify:full");
    break;
  case "vm":
    // vmtest's Git directory stays on the VM. Bind its successful run to this host's clean checkout.
    verify("vmtest -- pnpm verify");
    break;
  case "pre-push":
    process.exitCode = 1;
    try {
      if (verifiedPush()) {
        console.log("Verified commit receipt matched. Skipping pnpm verify.");
        process.exitCode = 0;
      }
    } catch {
      // Missing or unreadable state falls through to pnpm verify in the hook.
    }
    break;
  default:
    throw new Error("Expected verify, vm or pre-push");
}
