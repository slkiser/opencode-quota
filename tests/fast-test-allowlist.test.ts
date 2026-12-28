import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";

import { FAST_UNIT_TESTS } from "../vite.config.js";

it("lists each shared test once in sorted order", () => {
  expect(FAST_UNIT_TESTS).toEqual([...new Set(FAST_UNIT_TESTS)].sort());
});

it("keeps stateful tests out of shared workers", () => {
  const hazards = [
    /\bvi\s*\.\s*(mock|doMock|resetModules|stubEnv|stubGlobal|spyOn|useFakeTimers|setSystemTime)\b/,
    /\b(process\s*\.\s*(env|platform)|globalThis|setProcessPlatform|stubJsx|useOpencodeFolders|useProviderWorld)\b/,
    /\b(createQuotaStore|createServerContext|createLiveSettings|watchSettings|usePricingSettings|usePricingProviders)\b/,
    /\b(child_process|spawnSync|spawn|execFileSync|execFile|execSync|createServer)\b|\.listen\s*\(/,
  ];
  for (const file of FAST_UNIT_TESTS) {
    const source = readFileSync(join(import.meta.dirname, "..", file), "utf8");
    for (const hazard of hazards) expect(source, file).not.toMatch(hazard);
  }
});
