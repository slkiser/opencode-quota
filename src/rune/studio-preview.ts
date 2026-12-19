import { en } from "../gui/i18n.js";
import { ROLE_THEME, SIDEBAR_DIVIDER_ID } from "../settings/display.js";
import { PREVIEWS, type Item, type Source, type Target } from "../tui/window/studio-model.js";
import { sidebarTitle, toastInput, toastSentences } from "../view/text.js";
import type { Editors } from "./controls.js";
import type { RuneNode, RuneView } from "./host-types.js";
import { expanded, rail, type PanelEditing } from "./panel.js";
import { strip } from "./strip.js";
import { dragData, dragGroup, studioFor, type Studio } from "./studio-state.js";
import type { Screen } from "./surfaces.js";
import { body, ink, ui } from "./theme.js";

const WIDTH = 316;
const frame = { border: "border-weak", borderWidth: 1, radius: 10, fill: "surface-1", py: 10 };
const canDrag = () => !!ui.dragItem && !!ui.dropZone;

function drag(item: Source, label: string, grip: RuneNode, key: string, disabled = false) {
  if (!canDrag()) return grip;
  return ui.dragItem!(
    { key: "drag." + key, group: dragGroup(item), data: dragData(item), label, disabled },
    [grip],
  );
}

// Keep press handlers outside Rune's drag target so a drag never clicks the action.
function draggableAction(item: Source, label: string, action: RuneNode, disabled = false) {
  if (!canDrag()) return action;
  const grip = ui.row({ w: 16, revealOnHover: true }, [
    ui.text("⠿", { ...body, color: "text-weak" }),
  ]);
  return ui.row({ hoverGroup: true, align: "center", gap: 4 }, [
    drag(item, label, grip, dragData(item), disabled),
    action,
  ]);
}

function zone(s: Studio, group: string, key: string, node: RuneNode, onto?: Item) {
  if (!canDrag()) return node;
  return ui.dropZone!(
    {
      key,
      group,
      w: "full",
      onDrop: (event) => {
        if (event.group === group) s.drop(event, onto);
      },
    },
    [node],
  );
}

// External rows already carry their account prefix. Built-in accounts may share row IDs.
function rowKey(groupId: string, id: string) {
  return id.startsWith(groupId + ".") ? id : groupId + "." + id;
}

function panelEditing(s: Studio, editors: Editors): PanelEditing {
  const compact = s.surface === "collapsed";
  function select(target: Target, node: RuneNode, label: string, groupId?: string) {
    return ui.row(
      {
        key: "inspect." + target.part + "." + label,
        label: target.part + " · " + label,
        onPress: () => s.select(target, groupId),
        minW: 0,
        shrink: true,
      },
      [node],
    );
  }
  function handles(item: Item, label: string, content: RuneNode, groupId: string) {
    const key =
      item.kind === "provider"
        ? "provider:" + groupId
        : item.kind === "row"
          ? "row:" + rowKey(groupId, item.id)
          : dragData(item);
    const width = compact ? 80 : "full";
    const remove = item.kind === "divider" ? "Remove divider" : "Hide " + label;
    const grip = ui.row(
      {
        w: 16,
        revealOnHover: canDrag(),
        label: "Move " + label,
        onPress: canDrag()
          ? undefined
          : () =>
              s.select(
                {
                  item,
                  part:
                    item.kind === "divider"
                      ? "separator"
                      : item.kind === "provider"
                        ? "provider"
                        : "label",
                },
                groupId,
              ),
      },
      [ui.text("⠿", { ...body, color: "text-weak" })],
    );
    const line = ui.row({ hoverGroup: true, align: "center", w: width }, [
      drag(item, label, grip, key),
      ui.col({ minW: 0, grow: 1, shrink: true }, [content]),
      ui.row(
        {
          key: "hide." + key,
          w: 16,
          revealOnHover: true,
          label: remove,
          onPress: () => s.hide(item),
        },
        [ui.text("×", { size: 15, color: "text-weak" })],
      ),
    ]);
    if (!ui.frame) return line;
    return ui.frame(
      {
        w: width,
        keys: ["alt+ArrowUp", "alt+ArrowDown", "Delete"],
        onKey: ({ keyName }) => {
          if (keyName === "Delete") s.hide(item);
          if (keyName === "alt+ArrowUp") s.move(item, -1);
          if (keyName === "alt+ArrowDown") s.move(item, 1);
        },
      },
      [line],
    );
  }
  return {
    heading(group, part, node) {
      return select({ part, item: { kind: "provider", id: group.providerId } }, node, group.id);
    },
    block(group, node) {
      return zone(s, "provider", "drop.provider." + group.id, node, {
        kind: "provider",
        id: group.providerId,
      });
    },
    provider(group, node) {
      const item = { kind: "provider", id: group.providerId } as const;
      if (!compact) return handles(item, group.title, node, group.id);
      return zone(
        s,
        "provider",
        "drop.provider." + group.id,
        handles(item, group.title, select({ part: "provider", item }, node, group.id), group.id),
        item,
      );
    },
    row(group, id, render) {
      const item = { kind: "row", owner: group.providerId, id } as const;
      const key = rowKey(group.id, id);
      const selected = s.studio.selection;
      const rename =
        selected.state === "inspect" &&
        selected.target.part === "label" &&
        selected.target.item?.kind === "row" &&
        selected.target.item.id === id &&
        selected.groupId === group.id &&
        s.tree.rename(id);
      const label = s.lines.find((line) => line.id === id)?.label ?? id;
      const node = render((part, field) => {
        if (part === "label" && rename)
          return editors.field(
            "editor.sidebar." + key + ".name",
            "Rename " + label,
            s.settings.sidebar.names[id] ?? "",
            (text) => s.apply(rename.apply(text)),
            false,
            label,
            { width: 80, submit: s.overview },
          );
        return select({ part, item }, field, key, group.id);
      });
      return zone(
        s,
        dragGroup(item),
        "drop.row." + group.id + "." + id,
        handles(item, label, node, group.id),
        item,
      );
    },
    divider(next, node) {
      const slot = s.breaks.get(next.providerId);
      if (slot === undefined) return node;
      const item = { kind: "divider", slot } as const;
      const line = ui.col(
        {
          key: "divider." + slot,
          py: 6,
          w: "full",
          label: "Divider",
          onPress: () => s.select({ part: "separator", item }),
        },
        [node],
      );
      return zone(
        s,
        "provider",
        "drop.divider." + slot,
        handles(item, "Divider", line, next.id),
        item,
      );
    },
    session: (node) => select({ part: "session" }, node, "Session"),
  };
}

function sidebar(s: Studio, screen: Screen, editors: Editors) {
  const compact = s.surface === "collapsed";
  const toggle = () =>
    s.state.navigate(studioFor(compact ? "sidebar" : "collapsed", s.studio.preview));
  const title = compact ? "▸ Quota" : sidebarTitle(s.settings.words).replace("▼", "▾");
  const edit = panelEditing(s, editors);
  return ui.col({ ...frame, w: WIDTH, px: 8, gap: 8 }, [
    ui.row({ align: "center", justify: "between", w: "full" }, [
      ui.row(
        {
          pl: 16,
          align: "center",
          label: compact ? "Expand quota" : "Collapse quota",
          onPress: toggle,
          key: "flip",
        },
        [ui.text(title, { ...body, weight: "semibold", color: ink(s.settings, "title") })],
      ),
      ...(compact
        ? []
        : [
            ui.button({
              text: "Edit title",
              variant: "ghost",
              size: "small",
              onPress: () => s.select({ part: "title" }),
            }),
          ]),
    ]),
    ...(compact ? [rail(screen, toggle, edit)] : expanded(screen, WIDTH - 48, edit)),
  ]);
}

function hiddenTray(s: Studio) {
  const vertical = s.surface === "sidebar" || s.surface === "collapsed";
  const children = [ui.text("Hidden", { ...body, color: "text-weak", weight: "medium" })];
  for (const item of s.hidden) {
    if (item.kind === "divider") continue;
    const title =
      s.lines.find((line) => line.id === item.id)?.label ??
      s.snapshot?.providers.flatMap((p) => p.rows).find((row) => row.id === item.id)?.label ??
      item.id;
    const owner = item.kind === "row" && s.lines.find((line) => line.id === item.owner);
    const label = owner ? owner.label + " / " + title : title;
    const restore =
      item.kind === "row"
        ? ui.row({ gap: 6, align: "center" }, [
            ui.switch({
              key: "editor." + s.surface + "." + item.id,
              checked: false,
              label: "Restore " + label,
              onChange: ({ checked }) => {
                if (checked) s.apply(s.tree.toggleHidden(item.id));
              },
            }),
            ui.text(label, { ...body, truncate: true, shrink: true }),
          ])
        : ui.button({
            key: "restore." + item.id,
            text: "+ " + label,
            label: "Restore " + label,
            size: "small",
            variant: "ghost",
            onPress: () => s.apply(s.tree.toggleHidden(item.id)),
          });
    children.push(vertical ? draggableAction(item, label, restore) : restore);
  }
  let tray = ui.col({ ...frame, px: 10, w: "full", gap: 4 }, children);
  if (vertical) {
    if (s.surface === "sidebar")
      for (const [id, rows] of s.placement.rows)
        if (rows.length) tray = zone(s, "row:" + id, "hidden.row." + id, tray);
    tray = zone(s, "provider", "hidden.provider", tray);
  }
  return tray;
}

export function preview(s: Studio, editors: Editors, view: RuneView) {
  const { studio, surface, snapshot, settings } = s;
  // A simulated level must also win when pace disagrees or the two thresholds coincide.
  const level =
    studio.preview === "Warning" ? "warning" : studio.preview === "Low" ? "low" : undefined;
  const color = level && (settings.colors[level] ?? ROLE_THEME[level]);
  const sample = color
    ? { ...settings, colors: { ...settings.colors, good: color, warning: color, low: color } }
    : settings;
  // Settings can have a folder but no routed session. Keep the row clickable
  // without adding example tokens to the live panel or a test toast.
  const displaySnapshot =
    surface === "sidebar" && settings.sidebar.sessionTokens && snapshot && !snapshot.sessionTokens
      ? { ...snapshot, sessionTokens: { input: 42, cachedInput: 0, output: 7 } }
      : snapshot;
  const screen: Screen = displaySnapshot
    ? {
        ...s.screen,
        state: "ready",
        message: undefined,
        snapshot: displaySnapshot,
        settings: sample,
      }
    : s.screen;
  const actions: RuneNode[] = [];
  const none = ui.text(en["limits.none"], { ...body, color: "text-weak", wrap: true });
  let mock: RuneNode;
  if (surface === "statusLine") {
    const shown = strip(
      {
        ...screen,
        page: studio.start,
        move: (start) =>
          s.navigate({ start, selection: { state: "inspect", target: { part: "arrows" } } }),
      },
      view,
      WIDTH,
      {
        overflow: studio.overflow === "simulate",
        select: (group) =>
          s.select({ part: "statusName", item: { kind: "provider", id: group.providerId } }),
      },
    );
    mock = ui.col({ ...frame, w: WIDTH }, [shown ?? none]);
    actions.push(
      ui.row({ align: "center", gap: 8 }, [
        ui.text("Overflow", body),
        ui.switch({
          key: "overflow",
          label: "Overflow",
          checked: studio.overflow === "simulate",
          onChange: ({ checked }) =>
            s.navigate({ overflow: checked ? "simulate" : "natural", start: 0 }),
        }),
      ]),
    );
  } else if (surface === "toast") {
    const sentences = snapshot
      ? toastSentences(toastInput(snapshot, settings, { width: 66, nowMs: Date.now() }))
      : [];
    mock = ui.col({ ...frame, w: WIDTH, px: 12, gap: 6 }, [
      ui.text(en["toast.title"], { ...body, weight: "semibold" }),
      ...(sentences.length
        ? sentences.map((sentence) => ui.text(sentence, { ...body, wrap: true }))
        : [none]),
    ]);
    actions.push(
      ui.button({
        text: "Test toast",
        size: "small",
        disabled: !sentences.length,
        onPress: () => screen.testToast(sentences.join("\n"), settings.toast.seconds),
      }),
    );
  } else {
    mock = sidebar(s, screen, editors);
    const insert = { kind: "insert" } as const;
    if (surface === "sidebar") {
      const disabled = s.breaks.size >= s.placement.providers.length;
      actions.push(
        draggableAction(
          insert,
          "Divider",
          ui.button({
            text: "+ Divider",
            size: "small",
            variant: "ghost",
            disabled,
            onPress: () => s.move(insert, 1),
          }),
          disabled,
        ),
      );
    }
  }
  const known = new Set(snapshot?.providers.map((p) => p.providerId));
  const saved = s.state.draft()?.saved()?.providers ?? [];
  const { providerOrder, hidden, rowOrder } = settings[surface];
  const offline = [
    ...new Set([
      ...providerOrder,
      ...Object.keys(rowOrder),
      ...hidden.filter((id) => !id.includes(".")),
    ]),
  ]
    .filter((id) => snapshot && id !== SIDEBAR_DIVIDER_ID && !known.has(id))
    .map((id) => saved.find((p) => p.id === id)?.label ?? id);
  return ui.col({ w: WIDTH, gap: 10 }, [
    mock,
    ui.row({ gap: 2, align: "center" }, [
      ui.text("Simulate:", { ...body, color: "text-weak" }),
      ...PREVIEWS.map((value) =>
        ui.pill({
          key: "preview." + value,
          text: value,
          pressed: studio.preview === value,
          onPress: () => s.navigate({ preview: value }),
        }),
      ),
    ]),
    ...actions,
    hiddenTray(s),
    ...(offline.length
      ? [
          ui.text("Saved while offline: " + offline.join(", ") + " (keeps its spot when back)", {
            ...body,
            wrap: true,
            color: "text-weak",
          }),
        ]
      : []),
  ]);
}
