import { surfaceColor } from "../gui/surfaces-model.js";
import type { SurfaceSettings } from "../settings/display.js";
import type { Segment } from "../view/text.js";
import type { RuneUI } from "./host-types.js";

export const ui: RuneUI = require("@opencode/ui");

const tokens: Record<string, string> = {
  text: "text-strong",
  muted: "text-weak",
  accent: "text-interactive",
  green: "status-success",
  yellow: "status-warning",
  red: "status-danger-strong",
  blue: "status-info",
};

export function ink(
  settings: SurfaceSettings,
  role: Segment["role"],
  row?: Pick<Segment, "percent" | "paceLevel">,
) {
  const color = surfaceColor(settings, role, row?.percent, row?.paceLevel);
  return color.startsWith("#") ? ui.hex(color) : tokens[color];
}

export const body = { size: 12, lineHeight: 17.4, tabular: true } as const;
