/**
 * OpenCode Quota — Desktop window half (PsychoScript).
 *
 * OpenCode 2.6+ no longer renders the legacy Electron `.cjs` bundle (`dist/gui-experimental.cjs`);
 * it reads a plugin's Desktop GUI from `plugin.toml` and this zero-build `init.js`. This file is
 * the first surface of that migration: the `/quota` command opens the usage window, which reads
 * the quota snapshot from the server half over the `slkiser.opencode-quota` RPC (`Server.RpcAsync`)
 * and draws each provider and its rows with a progress bar. The remaining Desktop surfaces — the
 * side tab, titlebar pill, composer pill, status strip, toasts and the Settings page — port from
 * `src/gui/*` in later steps.
 *
 * The server half is unchanged: `src/plugin.ts` registers the slash commands, agent tools and
 * the RPC, and the TUI (`src/tui/*`) still draws the terminal UI.
 */
const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

const QUOTA_RPC_ID = "slkiser.opencode-quota";
/** The window re-checks the snapshot this often while it is open, like the TUI's poll. */
const POLL_SECONDS = 60;

module.exports = plugin.defineWindow((ctx) => {
  const server = ctx.GetService("Server");
  const sessions = ctx.GetService("Sessions");
  const windows = ctx.GetService("Windows");

  // --- state -----------------------------------------------------------------
  /** The latest `QuotaSnapshot`, or null before the first answer. */
  let snapshot = null;
  /** Why the last read failed, or null once a snapshot is in. */
  let failure = null;
  /** A read is on the way. */
  let loading = false;
  /** Fires on every state change; the render memo reads its version. */
  const changed = ctx.CreateSignal();
  const bump = () => changed.Fire();

  // --- RPC -------------------------------------------------------------------
  /** Calls one `slkiser.opencode-quota` method and returns its JSON body. */
  async function call(method, input, directory) {
    const resp = await server.RpcAsync(QUOTA_RPC_ID, method, input, { directory });
    if (!resp.ok) throw new Error(resp.error || `HTTP ${resp.status}`);
    return resp.json;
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

  async function refresh(directory, sessionID) {
    try {
      const out = await call("refresh", { reason: "manual", sessionID }, directory);
      snapshot = out && out.snapshot ? out.snapshot : snapshot;
      failure = null;
    } catch (err) {
      failure = String((err && err.message) || err);
    }
    bump();
  }

  /** The session this window shows, as the quota scope: its folder and id. */
  function routed() {
    const session = sessions.Routed();
    return session
      ? { directory: session.directory, sessionID: session.id }
      : { directory: undefined, sessionID: undefined };
  }

  // --- formatting ------------------------------------------------------------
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

  /** A thin bar of `percentRemaining`, clamped to 0..100. */
  function progressBar(row) {
    const percent = typeof row.percentRemaining === "number" ? row.percentRemaining : 0;
    const clamped = Math.max(0, Math.min(100, percent));
    return ui.box({ h: 6, grow: 1, fill: "surface-3", radius: 3 }, [
      ui.box({ h: 6, w: `${clamped}%`, fill: "accent", radius: 3 }),
    ]);
  }

  // --- rendering -------------------------------------------------------------
  function providerBlock(provider) {
    const rows = (provider.rows || []).map((row) =>
      ui.row({ gap: 8, align: "center", py: 6 }, [
        ui.text(row.label || row.id, { size: 13 }),
        ui.spacer(),
        ui.text(rowValue(row), { size: 13, color: "text-weak" }),
        progressBar(row),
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

  function body() {
    if (loading && !snapshot) {
      return ui.col({ pad: 16, gap: 8 }, [ui.shimmer("Checking quota…")]);
    }
    if (failure && !snapshot) {
      return ui.col({ pad: 16, gap: 8 }, [
        ui.text("Could not read quota", { color: "status-danger", weight: "semibold" }),
        ui.text(failure, { size: 12, color: "text-weak" }),
      ]);
    }
    if (!snapshot || !Array.isArray(snapshot.providers) || snapshot.providers.length === 0) {
      return ui.col({ pad: 16 }, [ui.text("No quota providers yet.", { color: "text-weak" })]);
    }
    return ui.col({ gap: 12 }, snapshot.providers.map(providerBlock));
  }

  // --- window + command ------------------------------------------------------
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
          ui.box({ grow: 1, scrollY: true, pad: 16 }, [body()]),
        ]),
      ),
  });

  ctx.AddCommand({
    id: "quota",
    title: "Quota: usage and limits",
    description: "Show quota and usage for the current session",
    keywords: "usage limits tokens cost",
    group: "OpenCode Quota",
    slash: { description: "Show quota and usage" },
    run: () => {
      const { directory, sessionID } = routed();
      windows.Open("usage");
      load(directory, sessionID);
    },
  });

  // Keep the window's data fresh while it is open, and re-read when the routed session changes.
  task.spawn(async () => {
    while (true) {
      await task.wait(POLL_SECONDS);
      if (!windows.IsOpen("usage")) continue;
      const { directory, sessionID } = routed();
      refresh(directory, sessionID);
    }
  });

  sessions.RoutedChanged.Connect(() => {
    if (!windows.IsOpen("usage")) return;
    const { directory, sessionID } = routed();
    load(directory, sessionID);
  });
});
