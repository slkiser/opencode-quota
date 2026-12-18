import { createSignal } from "solid-js";
import {
  createSettingsDraft as createCore,
  type ServerSettingsRpc,
  type SettingsShape,
  type SettingsDraft,
} from "../client/settings-draft.js";
export * from "../client/settings-draft.js";

export function createSettingsDraft(
  rpc: ServerSettingsRpc,
  initialShape: SettingsShape,
): SettingsDraft {
  return createCore(createSignal, rpc, initialShape);
}
