/**
 * OpenCode Quota — Desktop window half (PsychoScript).
 *
 * OpenCode 2.6+ no longer renders the legacy Electron `.cjs` bundle (`dist/gui-experimental.cjs`);
 * it reads a plugin's Desktop GUI from `plugin.toml` and this zero-build `init.js`. This file
 * ports the Desktop surfaces: the `/quota` command and usage window, the Quota tab in the
 * session's side region, the titlebar pill, the pill above the composer, and the status strip at
 * the window's bottom. They all read the quota snapshot from the server half over the
 * `slkiser.opencode-quota` RPC (`Server.RpcAsync`) and draw providers and their rows.
 *
 * The server half is unchanged: `src/plugin.ts` registers the slash commands, agent tools and
 * the RPC, and the TUI (`src/tui/*`) still draws the terminal UI. The full settings-driven
 * layout, pixel-precise strip pagination and the translated labels from `src/gui/*` follow in
 * later steps; this half draws every provider with a progress bar and the row's own numbers.
 */
const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

const QUOTA_RPC_ID = "slkiser.opencode-quota";
/** The surfaces re-check the snapshot this often, like the TUI's poll. */
const POLL_SECONDS = 60;

module.exports = plugin.defineWindow((ctx) => {
  const server = ctx.GetService("Server");
  const sessions = ctx.GetService("Sessions");
  const windows = ctx.GetService("Windows");
  const toast = ctx.GetService("Toast");

  // --- state -----------------------------------------------------------------
  /** The latest `QuotaSnapshot`, or null before the first answer. */
  let snapshot = null;
  /** Why the last read failed, or null once a snapshot is in. */
  let failure = null;
  /** A read is on the way. */
  let loading = false;
  /** Reset-notice ids already announced as toasts. */
  const seenNotices = new Set();
  /** Fires on every state change; every surface's memo reads its version. */
  const changed = ctx.CreateSignal();
  const bump = () => changed.Fire();

  // --- RPC -------------------------------------------------------------------
  /** Calls one `slkiser.opencode-quota` method and returns its JSON body. */
  async function call(method, input, directory) {
    const resp = await server.RpcAsync(QUOTA_RPC_ID, method, input, { directory });
    if (!resp.ok) throw new Error(resp.error || `HTTP ${resp.status}`);
    return resp.json;
  }

  /** Announces snapshot reset notices once, as toasts. */
  function announceResets(snap) {
    const notices = snap && Array.isArray(snap.resetNotices) ? snap.resetNotices : [];
    for (const notice of notices) {
      if (!notice.id || seenNotices.has(notice.id)) continue;
      seenNotices.add(notice.id);
      toast.Show({ title: notice.message || "Quota window reset" });
    }
  }

  async function load(directory, sessionID) {
    loading = true;
    bump();
    try {
      const out = await call("snapshot", sessionID ? { sessionID } : {}, directory);
      snapshot = out && out.snapshot ? out.snapshot : null;
      failure = null;
    } catch (err) {
      failure = String((err && err.message) || err);
    } finally {
      loading = false;
      bump();
    }
  }

  async function refresh(directory, sessionID, reason = "manual") {
    try {
      const out = await call("refresh", { reason, sessionID }, directory);
      snapshot = out && out.snapshot ? out.snapshot : snapshot;
      failure = null;
    } catch (err) {
      failure = String((err && err.message) || err);
    }
    announceResets(snapshot);
    bump();
  }

  /** The session this window shows, as the quota scope: its folder and id. */
  function routed() {
    const session = sessions.Routed();
    return session
      ? { directory: session.directory, sessionID: session.id }
      : { directory: undefined, sessionID: undefined };
  }

  // --- data helpers ----------------------------------------------------------
  function formatAmount(amount) {
    if (!amount || typeof amount.decimal !== "string") return "";
    const value = amount.decimal;
    const unit = amount.unit || {};
    if (unit.kind === "currency") {
      return unit.code === "USD" ? `$${value}` : `${value} ${unit.code}`;
    }
    if (unit.kind === "count") return `${value}${unit.unit || ""}`;
    if (unit.kind === "custom") return `${value}${unit.symbol || ""}`.trim();
    return value;
  }

  /** The row's number or text, from the most specific field it carries. */
  function rowValue(row) {
    if (typeof row.text === "string") return row.text;
    if (row.used && row.limit) return `${formatAmount(row.used)} / ${formatAmount(row.limit)}`;
    if (row.remaining && row.limit)
      return `${formatAmount(row.remaining)} / ${formatAmount(row.limit)}`;
    if (row.remaining) return `${formatAmount(row.remaining)} left`;
    if (row.amount) return formatAmount(row.amount);
    if (typeof row.flag === "boolean") return row.flag ? "Yes" : "No";
    return "";
  }

  /** The row's percent left, clamped to 0..100, or undefined for text-only rows. */
  function percentOf(row) {
    if (typeof row.percentRemaining !== "number") return undefined;
    return Math.max(0, Math.min(100, row.percentRemaining));
  }

  /** A row's level tone from its percent, as the composer pill colors it. */
  function toneOf(percent) {
    if (percent === undefined) return undefined;
    if (percent <= 5) return "danger";
    if (percent <= 25) return "warning";
    return "success";
  }

  /** The fill token for a row's bar. */
  function barFill(percent) {
    const tone = toneOf(percent);
    if (tone === "danger") return "status-danger";
    if (tone === "warning") return "status-warning";
    return "accent";
  }

  /** The provider's primary row, else its first row. */
  function primaryRow(provider) {
    const rows = provider.rows || [];
    return rows.find((row) => row.prominence === "primary") || rows[0];
  }

  function providers() {
    return snapshot && Array.isArray(snapshot.providers) ? snapshot.providers : [];
  }

  /** The row the composer pill shows: the current model's, else the first provider's. */
  function composerRow() {
    const list = providers();
    if (list.length === 0) return undefined;
    const current = snapshot.currentModelProviderIds;
    if (current && current.length > 0) {
      const serving = list.find((provider) => current.includes(provider.providerId));
      if (serving) return { provider: serving, row: primaryRow(serving) };
    }
    const first = list[0];
    return { provider: first, row: primaryRow(first) };
  }

  // --- UI helpers ------------------------------------------------------------
  /** A thin bar of `percent`, clamped to 0..100. Grows to its parent when `grow`. */
  function progressBar(percent, grow) {
    const clamped = Math.max(0, Math.min(100, percent ?? 0));
    const track = grow
      ? { h: 6, grow: 1, fill: "surface-3", radius: 3 }
      : { h: 6, w: 120, fill: "surface-3", radius: 3 };
    return ui.box(track, [ui.box({ h: 6, w: `${clamped}%`, fill: barFill(percent), radius: 3 })]);
  }

  /** One provider and its rows, for the sidebar tab and the usage window. */
  function providerBlock(provider) {
    const rows = (provider.rows || []).map((row) =>
      ui.row({ gap: 8, align: "center", py: 5 }, [
        ui.text(row.label || row.id, { size: 13 }),
        ui.spacer(),
        ui.text(rowValue(row), { size: 13, color: "text-weak" }),
        progressBar(percentOf(row), true),
      ]),
    );
    return ui.col({ gap: 2 }, [
      ui.text(provider.label || provider.providerId, {
        size: 13,
        weight: "semibold",
        color: "text-strong",
        py: 6,
      }),
      ...rows,
    ]);
  }

  /** The shared content of the sidebar tab and the usage window. */
  function content() {
    if (loading && !snapshot) {
      return ui.col({ pad: 12, gap: 8 }, [ui.shimmer("Checking quota…")]);
    }
    if (failure && !snapshot) {
      return ui.col({ pad: 12, gap: 8 }, [
        ui.text("Could not read quota", { color: "status-danger", weight: "semibold" }),
        ui.text(failure, { size: 12, color: "text-weak" }),
      ]);
    }
    const list = providers();
    if (list.length === 0) {
      return ui.col({ pad: 12 }, [ui.text("No quota providers yet.", { color: "text-weak" })]);
    }
    return ui.col({ gap: 12 }, list.map(providerBlock));
  }

  /** The bottom strip: one compact item per provider. */
  function stripContent() {
    const list = providers();
    if (list.length === 0) {
      return ui.row({ gap: 6, px: 8, py: 4 }, [
        ui.text(failure ? "Quota: check failed" : "Quota: no providers", {
          size: 12,
          color: "text-weak",
        }),
      ]);
    }
    const items = list.map((provider) => {
      const row = primaryRow(provider);
      const percent = row ? percentOf(row) : undefined;
      const value = row ? rowValue(row) : "";
      const text = `${provider.label}${value ? ` ${value}` : percent !== undefined ? ` ${percent}%` : ""}`;
      return ui.row({ gap: 6, align: "center" }, [
        ui.text(text, { size: 12, color: "text-weak" }),
        progressBar(percent, false),
      ]);
    });
    return ui.row({ gap: 16, px: 8, py: 4 }, items);
  }

  function openUsage() {
    const { directory, sessionID } = routed();
    windows.Open("usage");
    load(directory, sessionID);
  }

  // --- surfaces --------------------------------------------------------------
  // 1. The Quota tab in the session's side region.
  ctx.AddPanel({
    id: "quota",
    title: "Quota",
    description: "Quota and usage for this session",
    icon: "circle-check",
    order: 100,
    render: (view) => view.Memo("quota-panel", changed.Version(), () => content()),
  });

  // 2. The titlebar pill (the collapsed sidebar).
  ctx.AddTitlebarItem({
    id: "quota-titlebar",
    show: () => {
      const list = providers();
      if (list.length === 0) return null;
      const row = primaryRow(list[0]);
      const percent = row ? percentOf(row) : undefined;
      const label =
        percent !== undefined
          ? `${list[0].label} ${Math.round(percent)}%`
          : `${list[0].label} ${rowValue(row)}`;
      return { label: label.trim(), icon: "circle-check", pressed: false };
    },
    run: () => openUsage(),
  });

  // 3. The pill above the composer (the current model's limit).
  ctx.AddComposerPill({
    id: "quota-composer",
    show: () => {
      const pick = composerRow();
      if (!pick || !pick.row) return null;
      const percent = percentOf(pick.row);
      const value = percent !== undefined ? `${Math.round(percent)}%` : rowValue(pick.row);
      return {
        label: `${pick.provider.label} ${value}`.trim(),
        icon: "circle-check",
        tone: toneOf(percent),
        title: "OpenCode Quota",
      };
    },
    run: () => openUsage(),
  });

  // 4. The status strip at the window's bottom.
  ctx.AddSlot({
    id: "quota-status",
    at: "window.bottom",
    render: (view) => view.Memo("quota-strip", changed.Version(), () => stripContent()),
  });

  // 5. The usage window.
  ctx.AddWindow({
    id: "usage",
    title: "Quota",
    width: 520,
    height: 640,
    minWidth: 360,
    minHeight: 320,
    render: (view) =>
      view.Memo("usage-window", changed.Version(), () =>
        ui.col({ w: "100%", h: "100%" }, [
          ui.row({ px: 16, py: 12, gap: 8, align: "center" }, [
            ui.text("OpenCode Quota", { size: 15, weight: "bold" }),
            ui.spacer(),
            ui.button({
              text: "Refresh",
              onPress: () => {
                const { directory, sessionID } = routed();
                refresh(directory, sessionID);
              },
            }),
          ]),
          ui.divider(),
          ui.box({ grow: 1, scrollY: true, pad: 16 }, [content()]),
        ]),
      ),
  });

  // 6. The /quota command.
  ctx.AddCommand({
    id: "quota",
    title: "Quota: usage and limits",
    description: "Show quota and usage for the current session",
    keywords: "usage limits tokens cost",
    group: "OpenCode Quota",
    slash: { description: "Show quota and usage" },
    run: () => openUsage(),
  });

  // 7. The Settings page. Minimal: it states where the settings live and how many
  //    providers the surfaces show. The full controls (provider toggles, display,
  //    colors) port from src/gui/settings-page.tsx in a follow-up.
  ctx.AddSettingsPage({
    id: "quota",
    title: "OpenCode Quota",
    description: "Quota, usage and cost in OpenCode",
    icon: "circle-check",
    render: (view) =>
      view.Memo("quota-settings", changed.Version(), () =>
        ui.col({ pad: 16, gap: 8 }, [
          ui.text("Quota settings live in the plugin's settings.jsonc file.", {
            color: "text-weak",
          }),
          ui.text(`${providers().length} providers shown across the Desktop surfaces.`, {
            color: "text-weak",
          }),
        ]),
      ),
  });

  // --- keep data fresh -------------------------------------------------------
  // Load once at startup so the pills and strip have data before /quota is run.
  task.spawn(() => {
    const { directory, sessionID } = routed();
    load(directory, sessionID);
  });

  // Refresh on a poll, so every surface stays current without a manual check.
  task.spawn(async () => {
    await task.wait(POLL_SECONDS);
    while (true) {
      const { directory, sessionID } = routed();
      await refresh(directory, sessionID, "poll");
      await task.wait(POLL_SECONDS);
    }
  });

  sessions.RoutedChanged.Connect(() => {
    const { directory, sessionID } = routed();
    load(directory, sessionID);
  });
});
