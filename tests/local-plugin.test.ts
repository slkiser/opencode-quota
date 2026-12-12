import { expect, it, vi } from "vite-plus/test";

// A local OpenCode install can supply its host modules but fail to resolve the
// plugin's own packages. Neither entry point may need them during startup.
vi.mock("jsonc-parser", () => {
  throw new Error("Cannot find package 'jsonc-parser'");
});
vi.mock("@opentelemetry/api", () => {
  throw new Error("Cannot find package '@opentelemetry/api'");
});

it("loads the local TUI without installed dependencies", async () => {
  const { default: plugin } = await import("../dist/tui.js");
  expect(typeof plugin.setup).toBe("function");
});

it("loads the local server without installed dependencies", async () => {
  const { default: plugin } = await import("../dist/index.js");
  expect(typeof plugin.setup).toBe("function");
});
