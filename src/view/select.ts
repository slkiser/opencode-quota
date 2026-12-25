/**
 * Which providers and rows a surface shows, in which order and under which names. Pure:
 * every surface (TUI, Web text, CLI) picks its rows here from the snapshot and the display
 * settings.
 */
import type {
  ProviderSnapshot,
  QuotaError,
  QuotaRow,
  QuotaSnapshot,
  QuotaWindow,
  Words,
} from "../core/types.js";
import { ALL_PROVIDERS } from "../core/windows.js";
import { SIDEBAR_DIVIDER_ID, type SurfaceSettings } from "../settings/display.js";
import { resetCreditText } from "./format.js";

export type Surface = "sidebar" | "collapsed" | "statusLine" | "toast";

/**
 * What one surface shows: its section of the settings (`sidebar.hidden`, …). Ids not named in an
 * order follow in the snapshot's order.
 */
export type SurfaceRows = {
  /** Provider ids and row ids this surface leaves out. */
  hidden: string[];
  providerOrder: string[];
  /** Row ids per provider id. */
  rowOrder: Record<string, string[]>;
  /**
   * Your names for rows, by row id: on the sidebar, which the collapsed sidebar and the status
   * line share, and on the toast.
   */
  names?: Record<string, string>;
  /** Show a subscription plan after an account alias, such as "Work (Plus)". */
  showPlan?: boolean;
};

/** The window a provider shows in the collapsed sidebar and the status line. */
export type WindowChoice = "lowest" | QuotaWindow;

export type RowSettings = Record<Surface, SurfaceRows>;

type SidebarItem<T> = { kind: "divider" } | { kind: "providers"; groups: T[] };

/** Split already visible, ordered groups into runs with normal provider spacing inside each.
 * Only start a new run when its first visible account arrives, skipping empty sections. */
export function sidebarItems<T>(
  groups: readonly T[],
  order: readonly string[],
  providerId: (group: T) => string,
): SidebarItem<T>[] {
  const sections = new Map<string, number>();
  let section = 0;
  for (const id of order) {
    if (id === SIDEBAR_DIVIDER_ID) section++;
    else sections.set(id, section);
  }
  const items: SidebarItem<T>[] = [];
  let previous = 0;
  for (const group of groups) {
    // Unlisted providers follow every entry in the saved order.
    const current = sections.get(providerId(group)) ?? section;
    if (current !== previous) items.push({ kind: "divider" });
    const last = items.at(-1);
    if (last?.kind === "providers") last.groups.push(group);
    else items.push({ kind: "providers", groups: [group] });
    previous = current;
  }
  return items;
}

/** A row as a place shows it: `label` is your name for it, or its own; `named` says you named it. */
export type VisibleRow = { row: QuotaRow; label: string; named: boolean };

export function visibleRow(row: QuotaRow, names: Readonly<Record<string, string>>): VisibleRow {
  const name = names[row.id];
  return { row, label: name ?? row.label, named: name !== undefined };
}

/** One provider account on a surface: its title, its rows, and its last error. */
export type Group = {
  /** Provider id, qualified by its account for multi-login providers or by stable external account prefix. */
  id: string;
  providerId: string;
  /** "Claude" or "Claude (work)". */
  title: string;
  name: string;
  account?: string;
  rows: VisibleRow[];
  error?: QuotaError;
  /** True before the provider was ever checked. */
  unchecked: boolean;
};

/** A multi-account provider can serve several OpenCode providers at once. */
export function isCurrentGroup(
  snapshot: QuotaSnapshot,
  group: Pick<Group, "providerId" | "id">,
): boolean {
  if (!snapshot.currentModelProviderIds?.includes(group.providerId)) return false;
  if (!group.providerId.startsWith("ext-")) return true;
  const prefixes = snapshot.currentModelRowPrefixes?.[group.providerId];
  return prefixes?.includes(`${group.id}.`) ?? false;
}

/** Compact surfaces may omit the plan, but CLI quota must still name its source, including after a login alias. */
export function compactName(group: Group): string {
  if (group.providerId.startsWith("ext-")) return group.title;
  if (
    group.providerId === "openai" &&
    /(?:^| \()Codex CLI(?:, |\)$|$)/u.test(group.account ?? "")
  ) {
    return group.id.endsWith(".codex_credits") ? `${group.name} (Codex CLI)` : "Codex CLI";
  }
  return group.name;
}

/** Keep distinguishing plans when two accounts would otherwise share a title.
 * Reserve original labels too, since a collision can put either one back. */
function withoutPlans(provider: ProviderSnapshot, groups: Group[]): Group[] {
  if (provider.providerId === "quota-providers" || provider.providerId.startsWith("ext-"))
    return groups;
  // An error heading can remain even when all of its rows are hidden.
  const aliases = new Map(provider.rows.map((row) => [row.account, row.accountWithoutPlan]));
  return groups.map((group) => {
    const account = aliases.get(group.account);
    if (!account) return group;
    const collision = groups.some(
      (other) =>
        other !== group && (other.account === account || aliases.get(other.account) === account),
    );
    return collision ? group : { ...group, account, title: `${group.name} (${account})` };
  });
}

/** `ids` first in the given order, then the rest in their own order. */
export function ordered<T>(
  items: readonly T[],
  idOf: (item: T) => string,
  order: readonly string[],
): T[] {
  const rank = new Map(order.map((id, index) => [id, index]));
  return items
    .map((item, index) => ({ item, index, rank: rank.get(idOf(item)) ?? order.length + index }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ item }) => item);
}

/**
 * A provider's rows, one group per account in the order the accounts first appear. The
 * provider's last error shows once, on its first shown group: the one the collapsed sidebar,
 * the status line and the big bar show first. A failed check can't be told apart by account
 * (a custom source that failed has none), so the other accounts keep their rows without it.
 */
function groupsOf(provider: ProviderSnapshot, rows: VisibleRow[]): Group[] {
  // A publisher may omit a label or give two logins the same one. Its account
  // prefix is stable across renames, expiration and reordering.
  if (provider.providerId.startsWith("ext-")) {
    const groups = new Map<string, Group>();
    for (const item of rows) {
      const { id, account } = item.row;
      const prefix = id.slice(0, id.lastIndexOf("."));
      let group = groups.get(prefix);
      if (!group) {
        group = {
          id: prefix,
          providerId: provider.providerId,
          name: provider.label,
          account,
          title: account ? `${provider.label} (${account})` : provider.label,
          rows: [],
          unchecked: false,
        };
        groups.set(prefix, group);
      }
      group.rows.push(item);
    }
    // As for built-in providers, a provider-wide error belongs on the first visible account.
    const accounts = [...groups.values()];
    if (provider.error && accounts[0]) accounts[0].error = provider.error;
    return accounts;
  }
  const accounts = [...new Set(provider.rows.map((row) => row.account))];
  if (accounts.length === 0) accounts.push(undefined);
  const several = accounts.length > 1;
  const unchecked = provider.checkedAtMs === undefined && provider.rows.length === 0;
  const group = (account: string | undefined, own: VisibleRow[]): Group => ({
    id:
      several && account !== undefined
        ? `${provider.providerId} (${account})`
        : provider.providerId,
    providerId: provider.providerId,
    title: account ? `${provider.label} (${account})` : provider.label,
    name: provider.label,
    ...(account === undefined ? {} : { account }),
    rows: own,
    unchecked,
  });
  const groups = accounts
    .map((account) =>
      group(
        account,
        rows.filter((item) => item.row.account === account),
      ),
    )
    // An account whose rows are all hidden is left out.
    .filter((item) => provider.rows.length === 0 || item.rows.length > 0);
  if (!provider.error) return groups;
  // Every row hidden: the error still shows, on a line of the provider's own.
  const [first = group(several ? undefined : accounts[0], []), ...rest] = groups;
  return [{ ...first, error: provider.error }, ...rest];
}

/**
 * The providers and rows `surface` shows, in order, with your row names: the toast's on toasts,
 * the sidebar's everywhere else.
 */
export function visibleGroups(
  snapshot: QuotaSnapshot,
  settings: RowSettings,
  surface: Surface,
  words: Words,
  resets?: { format: SurfaceSettings["sidebar"]["resetCredits"]; separator: string; nowMs: number },
): Group[] {
  const shown = settings[surface];
  const names = settings[surface === "toast" ? "toast" : "sidebar"].names ?? {};
  const hidden = new Set(shown.hidden);
  if (resets?.format === "off") hidden.add("openai.reset_credits");
  const currentModel = words.onlyCurrentModel ? snapshot.currentModelProviderIds : undefined;
  const rowPrefixes = words.onlyCurrentModel ? snapshot.currentModelRowPrefixes : undefined;
  const providers = ordered(
    snapshot.providers,
    (provider) => provider.providerId,
    shown.providerOrder,
  ).filter(
    (provider) =>
      !hidden.has(provider.providerId) &&
      (currentModel === undefined || currentModel.includes(provider.providerId)),
  );
  const groups = providers.flatMap((provider) => {
    // A provider whose rows serve different models shows only those of the current one.
    const prefixes = rowPrefixes?.[provider.providerId];
    const rows = ordered(provider.rows, (row) => row.id, shown.rowOrder[provider.providerId] ?? [])
      .filter((row) => !hidden.has(row.id))
      .filter(
        (row) => prefixes === undefined || prefixes.some((prefix) => row.id.startsWith(prefix)),
      )
      .filter((row) => words.detail === "detailed" || row.prominence === "primary")
      .map((row) =>
        visibleRow(
          resets && row.id === "openai.reset_credits"
            ? {
                ...row,
                text: resetCreditText(row, resets.format, resets.separator, words, resets.nowMs),
              }
            : row,
          names,
        ),
      );
    const accounts = groupsOf(provider, rows);
    return shown.showPlan === false ? withoutPlans(provider, accounts) : accounts;
  });

  // Only a single account has the bare provider id, unless the collective prefix is turned off.
  // A partial failure may belong to a different custom source with no rows, so keep the collective
  // heading there; check collisions before mutating so duplicate custom names stay distinct.
  const canUnwrap = (group: Group) => {
    if (!group.account || group.error) return false;
    const name = group.account.toLowerCase();
    return !groups.some(
      (other) =>
        other !== group &&
        (other.name.toLowerCase() === name ||
          other.title.toLowerCase() === name ||
          (other.providerId === "quota-providers" && other.account?.toLowerCase() === name)),
    );
  };
  const customCandidates =
    words.customProviderPrefix !== false
      ? groups.filter((group) => group.id === "quota-providers")
      : groups.filter((group) => group.providerId === "quota-providers");
  for (const custom of customCandidates.filter(canUnwrap)) {
    custom.name = custom.account!;
    custom.title = custom.account!;
    delete custom.account;
  }
  return groups;
}

/**
 * The window a group shows in the collapsed sidebar or the status line, and the one its Settings
 * ‹ › shows: its provider's own pick; else the pick for all providers when one of its rows with a
 * percent has that window; else "lowest" (where `pickRow` would fall back anyway).
 */
export function windowFor(
  windows: Readonly<Record<string, WindowChoice>>,
  group: Pick<Group, "providerId" | "rows">,
): WindowChoice {
  const all = windows[ALL_PROVIDERS];
  const hasAll = group.rows.some(
    ({ row }) => row.percentRemaining !== undefined && row.window === all,
  );
  return windows[group.providerId] ?? (all !== undefined && hasAll ? all : "lowest");
}

/**
 * The one row a group shows in the collapsed sidebar and the status line: the preferred
 * window's row; with "lowest", or when the group has no row of that window, the row with the
 * least left; else the first row.
 */
export function pickRow(
  group: Pick<Group, "rows">,
  choice: WindowChoice = "lowest",
): VisibleRow | undefined {
  const withPercent = group.rows.filter((item) => item.row.percentRemaining !== undefined);
  const preferred = withPercent.find((item) => choice !== "lowest" && item.row.window === choice);
  if (preferred) return preferred;
  const primary = withPercent.filter((item) => item.row.prominence === "primary");
  const candidates = primary.length > 0 ? primary : withPercent;
  const lowest = [...candidates].sort(
    (a, b) => (a.row.percentRemaining as number) - (b.row.percentRemaining as number),
  )[0];
  return lowest ?? group.rows[0];
}

/** Keep the independent Codex balance beside the chosen window on the status line.
 * Rows already carry surface hiding, ordering and custom names. */
export function statusGroups(
  groups: Group[],
  windows: Readonly<Record<string, WindowChoice>>,
): Group[] {
  return groups.flatMap((group) => {
    const credits = group.rows.find(({ row }) => row.id === "openai.codex_credits");
    if (!credits) return [group];
    const creditGroup: Group = {
      ...group,
      id: `${group.id}.codex_credits`,
      name: credits.label,
      title: group.account ? `${credits.label} (${group.account})` : credits.label,
      rows: [credits],
    };
    // A snapshot cannot attribute a failed refresh to a login: warn on all its balances.
    const providerError = groups.find(
      (other) => other.providerId === group.providerId && other.error,
    )?.error;
    if (providerError) creditGroup.error = providerError;
    if (pickRow(group, windowFor(windows, group)) === credits) return [creditGroup];
    return [group, creditGroup];
  });
}
