import type { GuiQuota } from "../client/gui-bridge.js";
import { rpcErrorMessage } from "../client/quota-client.js";
import type { UsageReport } from "../core/usage.js";
import { t } from "../gui/i18n.js";
import { limitProviders } from "../gui/limits-model.js";
import {
  usageProviders,
  usageQuery,
  WINDOW_RANGES,
  type UsageChoice,
  type UsageScope,
  type UsageMode,
} from "../gui/usage-model.js";
import type { Editors } from "./controls.js";
import type { RuneNode, RuneServices } from "./host-types.js";
import { limits } from "./limits.js";
import type { Scope } from "./rpc-transport.js";
import type { Screen } from "./surfaces.js";
import { body, ink, ui } from "./theme.js";
import { usage, type Detail } from "./usage.js";

type Answer = { report: UsageReport; label: string };
type Request =
  | { state: "idle" | "invalid" }
  | { state: "loading"; previous?: Answer }
  | { state: "error"; message: string }
  | { state: "ready"; answer: Answer };
type Tab = "limits" | UsageMode;
type Dialog =
  | { state: "limits" }
  | { state: "usage"; mode: UsageMode; request: Request; detail: Detail };
const tabs: Tab[] = ["limits", "cost", "tokens"];
function visible(request: Request) {
  if (request.state === "ready") return request.answer;
  if (request.state === "loading") return request.previous;
}
function question(choice: UsageChoice) {
  if (choice.scope !== "all") return t("scope." + choice.scope);
  return choice.range === "between" ? choice.from + " – " + choice.to : t("range." + choice.range);
}

export function createDialog(
  quota: GuiQuota,
  scope: Scope,
  editors: Editors,
  active: () => boolean,
  invalidate: () => void,
) {
  let dialog: Dialog = { state: "limits" };
  let asked = 0;
  let day: string | undefined;
  let provider: string | undefined;
  let limitProvider: string | undefined;
  const choice: UsageChoice = {
    scope: "all",
    sessionID: scope.sessionID,
    range: "7d",
    from: "",
    to: "",
  };
  function update() {
    if (active()) invalidate();
  }
  function ask(tab: Tab, reset = true) {
    if (!active()) return;
    const id = ++asked;
    if (tab === "limits") {
      dialog = { state: "limits" };
      update();
      return;
    }
    const previous = dialog.state === "usage" ? visible(dialog.request) : undefined;
    const detail: Detail =
      !reset && dialog.state === "usage" ? dialog.detail : { state: "summary", by: "model" };
    if (reset) day = undefined;
    const query = usageQuery(choice);
    const next: Dialog = { state: "usage", mode: tab, detail, request: { state: "idle" } };
    dialog = next;
    if (!query) {
      next.request = { state: "invalid" };
      update();
      return;
    }
    const label = question(choice);
    next.request = { state: "loading", previous };
    update();
    void quota.usage(query, scope.directory).then(
      (report) => {
        if (id !== asked || !active()) return;
        next.request = { state: "ready", answer: { report, label } };
        update();
      },
      (error) => {
        if (id !== asked || !active()) return;
        next.request = {
          state: "error",
          message: t("usage.error", { message: rpcErrorMessage(error) }),
        };
        update();
      },
    );
  }
  function filters(mode: UsageMode, invalid: boolean) {
    function change(patch: Partial<UsageChoice>) {
      if (dialog.state !== "usage" || !active()) return;
      Object.assign(choice, patch);
      ask(mode);
    }
    const scopes: UsageScope[] = ["all", "session", "tree"];
    const nodes = [
      ui.row(
        { gap: 5, wrap: true, label: t("scope.label") },
        scopes.map((scope) =>
          ui.pill({
            key: "scope." + scope,
            text: t("scope." + scope),
            pressed: choice.scope === scope,
            onPress: () => change({ scope }),
          }),
        ),
      ),
    ];
    if (choice.scope === "all") {
      nodes.push(
        ui.row(
          { gap: 5, wrap: true },
          WINDOW_RANGES.map((range) =>
            ui.pill({
              key: "range." + range,
              text: t("range." + range),
              pressed: choice.range === range,
              onPress: () => change({ range }),
            }),
          ),
        ),
      );
      if (choice.range === "between") {
        nodes.push(
          ui.row(
            { gap: 6, wrap: true, align: "center" },
            (["from", "to"] as const).flatMap((key) => [
              ui.text(t("range." + key), body),
              editors.field(
                "range." + key,
                t("range." + key),
                choice[key],
                (text) => {
                  if (choice[key] !== text && choice.scope === "all" && choice.range === "between")
                    change({ [key]: text });
                },
                invalid,
                "YYYY-MM-DD",
              ),
            ]),
          ),
        );
      }
    } else nodes.push(ui.text(t("range.wholeSession"), body));
    return nodes;
  }
  function providers(
    options: [string, string][],
    pick: string | undefined,
    set: (next?: string) => void,
  ) {
    return ui.row({ gap: 5, wrap: true, label: t("provider.filter") }, [
      ui.pill({
        key: "providers.all",
        text: t("provider.all"),
        pressed: pick === undefined,
        onPress: () => set(),
      }),
      ...options.map(([key, name]) =>
        ui.pill({
          text: name,
          key: "filter." + key,
          pressed: pick === key,
          onPress: () => set(key),
        }),
      ),
    ]);
  }
  function content(screen: Screen, width: number, i18n: RuneServices["I18n"]): RuneNode[] {
    const current = dialog;
    if (current.state === "limits") {
      const list = screen.snapshot ? limitProviders(screen.snapshot) : [];
      const pick = list.some(([id]) => id === limitProvider) ? limitProvider : undefined;
      const nodes = limits(screen, width, i18n, pick);
      if (list.length > 1)
        nodes.splice(
          screen.snapshot?.sessionTokens ? 1 : 0,
          0,
          providers(list, pick, (value) => {
            limitProvider = value;
            update();
          }),
        );
      return nodes;
    }
    const { request, mode, detail } = current;
    const nodes = filters(mode, request.state === "invalid");
    if (request.state === "invalid" || request.state === "error") {
      const error =
        request.state === "error"
          ? request.message
          : t(choice.scope === "all" ? "range.badDates" : "scope.needsSession");
      nodes.push(ui.text(error, { ...body, color: "status-danger-strong", wrap: true }));
    }
    const answer = visible(request);
    if (request.state === "loading")
      nodes.push(
        ui.text(t("usage.loading") + (answer ? " · " + answer.label : ""), {
          ...body,
          color: "text-weak",
        }),
      );
    if (answer) {
      const show = (detail: Detail) => {
        current.detail = detail;
        day = undefined;
        update();
      };
      const list = usageProviders(answer.report);
      const picked = list.some(([id]) => id === provider) ? provider : undefined;
      if (list.length)
        nodes.push(
          providers(list, picked, (value) => {
            provider = value;
            show({ state: "summary", by: "model" });
          }),
        );
      nodes.push(
        ...usage({
          report: answer.report,
          mode,
          provider: picked,
          width: width - 44,
          day,
          detail,
          show,
          selectDay(date) {
            day = date;
            update();
          },
        }),
      );
    }
    return nodes;
  }
  const tab = (): Tab => (dialog.state === "limits" ? "limits" : dialog.mode);
  return {
    tab,
    ask,
    version: () => editors.version(),
    render(screen: Screen, width: number, i18n: RuneServices["I18n"], settings: () => void) {
      const value = tab();
      const loading = dialog.state === "usage" && dialog.request.state === "loading";
      const header = ui.row({ w: "full", gap: 8, wrap: true, align: "center" }, [
        ui.text(t("view." + value), {
          size: 18,
          weight: "semibold",
          grow: 1,
          color: ink(screen.settings, "title"),
        }),
        // Rune's segmented control displays icons and uses labels only as tooltips.
        ui.row(
          { key: "views", gap: 4, wrap: true },
          tabs.map((id) =>
            ui.pill({
              key: "view." + id,
              text: t("view." + id),
              pressed: value === id,
              onPress: () => {
                if (value !== id) ask(id);
              },
            }),
          ),
        ),
        ui.button({
          text: "Refresh",
          size: "small",
          variant: "neutral",
          loading: screen.activity === "refreshing" || loading,
          onPress: () => {
            screen.refresh();
            if (value !== "limits") ask(value, false);
          },
        }),
        ui.button({ text: "Settings", size: "small", variant: "ghost", onPress: settings }),
      ]);
      return ui.col({ w: "full", h: "full", gap: 12, pad: 16 }, [
        header,
        ui.col(
          { w: "full", grow: 1, shrink: true, minH: 0, scrollY: true, gap: 12 },
          content(screen, width, i18n),
        ),
      ]);
    },
  };
}
export type QuotaDialog = ReturnType<typeof createDialog>;
