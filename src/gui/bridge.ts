import { createSignal } from "solid-js";
import {
  createGuiQuota as createCore,
  type GuiQuotaHost,
  type GuiQuota,
} from "../client/gui-bridge.js";
export * from "../client/gui-bridge.js";

export function createGuiQuota(host: GuiQuotaHost): GuiQuota {
  return createCore(createSignal, host);
}
