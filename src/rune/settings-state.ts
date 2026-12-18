import type { GuiQuota } from "../client/gui-bridge.js";
import { isRpcUnavailable, rpcErrorMessage } from "../client/quota-client.js";
import {
  createSettingsDraft,
  settingsShape,
  type SettingsDraft,
} from "../client/settings-draft.js";
import { t } from "../gui/i18n.js";
import { createHostSignalFactory } from "../lib/signal.js";
import type { QuotaRpcSettingsOutput, QuotaRpcSettingsSchemaOutput } from "../rpc.js";

type Page =
  | { state: "idle" }
  | { state: "loading"; id: number }
  | { state: "error"; message: string }
  | { state: "ready"; schema: QuotaRpcSettingsSchemaOutput; draft: SettingsDraft };
type Action =
  | { state: "idle" | "confirm" }
  | { state: "saving"; key?: string }
  | { state: "success" | "error"; message: string };
type Reading =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ready"; text: string };

// A page lives with its quota watch, independent of how often Desktop renders its
// header and body. A snapshot arriving during the draft's read wins over that read.
export function createSettingsPageState(
  data: GuiQuota,
  refresh = () => {},
  active = () => true,
  sessionID?: string,
) {
  let page: Page = { state: "idle" };
  let action: Action = { state: "idle" };
  let draft: SettingsDraft | undefined;
  let offered: QuotaRpcSettingsOutput | undefined;
  let request = 0;
  const invalid = new Map<string, string>();
  const info: Record<"status" | "notices", Reading> = {
    status: { state: "loading" },
    notices: { state: "loading" },
  };
  const update = () => {
    if (active()) refresh();
  };
  function set(next: Action) {
    action = next;
    update();
  }
  async function read(key: keyof typeof info, id: number) {
    let reading: Reading;
    try {
      const text =
        key === "status"
          ? await data.status(sessionID)
          : (await data.notices())
              .map((n) => [n.message, n.url].filter(Boolean).join(" "))
              .join("\n") || t("plugin.noNotices");
      reading = { state: "ready", text };
    } catch (error) {
      reading = {
        state: "error",
        message: t("plugin.loadFailed", { message: rpcErrorMessage(error) }),
      };
    }
    if (active() && request === id) {
      info[key] = reading;
      update();
    }
  }
  async function load() {
    if (!active() || page.state === "loading" || action.state === "saving") return;
    const id = ++request;
    page = { state: "loading", id };
    update();
    try {
      const schema = await data.settingsSchema();
      if (!active() || id !== request) return;
      const shape = settingsShape(schema.rules);
      if (draft) draft.reshape(shape);
      else draft = createSettingsDraft(createHostSignalFactory(update), data, shape);
      await draft.load();
      if (!active() || id !== request) return;
      page = { state: "ready", draft, schema };
      for (const key of ["status", "notices"] as const) {
        info[key] = { state: "loading" };
        void read(key, id);
      }
    } catch (error) {
      if (!active() || id !== request) return;
      page = {
        state: "error",
        message: isRpcUnavailable(error)
          ? t("settings.unavailable")
          : t("settings.error", { message: rpcErrorMessage(error) }),
      };
    }
    update();
  }
  async function save(key?: string, value?: unknown) {
    if (!active() || page.state !== "ready" || action.state === "saving") return;
    if (!key && (invalid.size || !page.draft.dirty())) return;
    set({ state: "saving", key });
    try {
      if (key) await page.draft.saveNow(key, value);
      else await page.draft.save();
      if (active()) set({ state: "success", message: t("settings.saved") });
    } catch (error) {
      if (active())
        set({
          state: "error",
          message: t("settings.saveFailed", { message: rpcErrorMessage(error) }),
        });
    }
  }
  let prices: Action = { state: "idle" };
  return {
    load,
    save,
    invalid,
    info,
    page: () => page,
    action: () => action,
    draft: () => draft,
    prices: () => prices,
    async download() {
      if (!active() || prices.state === "saving") return;
      prices = { state: "saving" };
      update();
      try {
        const result = await data.downloadPrices();
        if (active()) prices = { state: result.ok ? "success" : "error", message: result.message };
      } catch (error) {
        if (active()) prices = { state: "error", message: rpcErrorMessage(error) };
      }
      update();
    },
    receive(next: QuotaRpcSettingsOutput) {
      if (!active() || next === offered) return;
      offered = next;
      draft?.receive(next);
    },
    preview() {
      if (!draft?.saved()) return;
      return {
        ...draft.saved()?.values,
        ...Object.fromEntries(draft.changedKeys().map((key) => [key, draft?.value(key)])),
      };
    },
    edit(change: () => void) {
      if (!active() || page.state !== "ready") return;
      if (action.state !== "saving") action = { state: "idle" };
      change();
      update();
    },
    discard() {
      if (!active() || action.state === "saving" || !draft) return;
      if (action.state !== "confirm") {
        set({ state: "confirm" });
        return;
      }
      invalid.clear();
      draft.discard();
      set({ state: "idle" });
    },
    cancel() {
      if (active() && action.state === "confirm") set({ state: "idle" });
    },
  };
}
export type SettingsState = ReturnType<typeof createSettingsPageState>;
