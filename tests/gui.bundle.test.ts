import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";

const folder = new URL("../dist/gui-experimental/", import.meta.url);
const source = readFileSync(new URL("init.js", folder), "utf8");

describe("Rune Desktop bundle", () => {
  it("publishes a window half with the package version and only local RPC privileges", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    expect(pkg.exports["./gui-experimental"]).toBe("./dist/gui-experimental/plugin.toml");
    expect(readdirSync(folder).sort()).toEqual(["init.js", "plugin.toml"]);
    expect(readFileSync(new URL("plugin.toml", folder), "utf8").trim().split(/\r?\n/u)).toEqual([
      'id = "opencode-quota"',
      'name = "OpenCode Quota"',
      `version = "${pkg.version}"`,
      'contract = "1.21"',
      'entry = "init.js"',
      'capabilities = ["server-write"]',
    ]);
    expect(source).not.toContain("__OQ_VERSION__");
  });

  it("requires only Rune host modules", () => {
    const required = [...source.matchAll(/\brequire\((["'`])([^"'`]+)\1\)/gu)].map((m) => m[2]);
    expect(required.sort()).toEqual(["@opencode/plugin", "@opencode/ui"]);
    expect(source.match(/\brequire\s*\(/gu)).toHaveLength(2);
  });

  it("avoids unavailable runtime globals, private fields and dynamic imports", () => {
    for (const pattern of [
      /\bIntl\b/u,
      /\bSymbol\s*\(/u,
      /node:|solid-js/u,
      /\bimport\s*\(/u,
      /(?:\.|^\s*|[{;]\s*)#[a-z_$][\w$]*/imu,
      /\b(?:document|process|Buffer|HTMLElement|structuredClone)\b/u,
      /\bwindow\.(?:addEventListener|location|document)\b/u,
    ])
      expect(source.match(pattern)?.[0], String(pattern)).toBeUndefined();
  });

  it("uses contract 1.21 nodes throughout the shipped UI", () => {
    expect(source).not.toMatch(/\bui\.(?:tabs|slider|collapsible|input|scroll|stack|card)\s*\(/u);
    expect(source).not.toContain("ui.segmented(");
    for (const node of ["row", "settingsList", "settingsRow", "select", "field", "pill"])
      expect(source).toContain("ui." + node + "(");
  });

  it("leaves out server provider, credential, redaction and settings validation code", () => {
    for (const marker of [
      "unknown provider id(s):",
      "credential source is not bound",
      "copilot-quota-token.json",
      "src/core/redact.ts",
    ])
      expect(source.includes(marker), marker).toBe(false);
  });
});
