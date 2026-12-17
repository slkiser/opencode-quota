import { surfaceColor } from "../gui/surfaces-model.js";
import type { SurfaceSettings } from "../settings/display.js";
import type { Segment } from "../view/text.js";
import type { RuneUI } from "./host-types.js";

export const ui: RuneUI = require("@opencode/ui");

const tokens: Record<string, string> = {
  text: "text-base",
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

export function spans(settings: SurfaceSettings, segments: Segment[]) {
  return segments
    .filter((part) => part.text)
    .map((part) =>
      ui.text(part.text, {
        size: 12,
        mono: true,
        color: ink(settings, part.role, part),
        ...(part.bold ? { weight: "semibold" } : {}),
      }),
    );
}
