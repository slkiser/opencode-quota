import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

export type TestProjectName = "fast" | "isolated";

const ISOLATION_PATTERNS = [
  /\bvi\.(?:mock|doMock|resetModules)\s*\(/u,
  /\buseOpencodeFolders\b/u,
  /\b(?:setProcessPlatform|process\.platform)\b/u,
  /\bvi\.stub(?:Env|Global)\s*\(/u,
  /\bprocess\.env\b/u,
  /\b(?:createQuotaStore|usePricingSettings|usePricingProviders)\b/u,
  /\b(?:createServerContext|createLiveSettings|watchSettings)\b/u,
  /\b(?:spawn|spawnSync|execFile|execFileSync|execFileAsync|execSync)\s*\(/u,
  /\bcreateServer\s*\(/u,
  /\.listen\s*\(/u,
  /\b(?:globalThis|global)\.[A-Za-z_$][\w$]*\s*=/u,
] as const;

export function requiresIsolatedProject(source: string): boolean {
  return ISOLATION_PATTERNS.some((pattern) => pattern.test(source));
}

function collectTestFiles(directory: string, files: string[]): void {
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) collectTestFiles(path, files);
    else if (entry.isFile() && entry.name.endsWith(".test.ts")) files.push(path);
  }
}

export function discoverTestFiles(testsDirectory = resolve("tests")): string[] {
  const files: string[] = [];
  collectTestFiles(testsDirectory, files);
  return files.sort((a, b) => a.localeCompare(b));
}

export function classifyTestFiles(
  testsDirectory = resolve("tests"),
): Record<TestProjectName, string[]> {
  const projects: Record<TestProjectName, string[]> = { fast: [], isolated: [] };
  for (const file of discoverTestFiles(testsDirectory)) {
    const project = requiresIsolatedProject(readFileSync(file, "utf8")) ? "isolated" : "fast";
    projects[project].push(relative(process.cwd(), file).replaceAll("\\", "/"));
  }
  return projects;
}

export function classifyTestFile(file: string): TestProjectName {
  return requiresIsolatedProject(readFileSync(file, "utf8")) ? "isolated" : "fast";
}
