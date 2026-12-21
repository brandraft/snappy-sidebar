// Pure sidebar model: no host imports, so every rule here runs under `node --test`.

export const NEW_TAB_URL = "ardia://newtab";

/** The `ardia/tabs` TAB_INFO fields the sidebar reads. */
export type Tab = {
  id: string;
  windowId: string;
  url: string;
  title: string;
  profile: string;
  profileName?: string;
  active: boolean;
  pinned?: boolean;
  pinKind: "tile" | "row" | null;
  homeUrl?: string | null;
  groupId: string | null;
  order: number | null;
  favicon?: string | null;
  loading?: boolean;
  audible?: boolean;
  muted?: boolean;
  discarded?: boolean;
  asleep?: boolean;
  unloaded?: boolean;
  unreadCount?: number;
};

/** One entry of `layout().groups` from `ardia/tabs`. */
export type Group = {
  id: string;
  title: string;
  color: string | null;
  icon: string | null;
  collapsed: boolean;
  pinned?: boolean;
  parentId: string | null;
};

/** Subset of `layout({ windowId })` cached per window. */
export type WindowLayout = {
  profile: string | null;
  tabIds: string[] | null;
  groups: Group[];
};

export type Ui = {
  filter: string;
  /** Tab the user pressed; drawn active before the host confirms. */
  pending: string | null;
  /** True once the host answered for `pending`; the next host event then wins. */
  settled: boolean;
  /** Tabs closed by the user that the host hasn't settled yet. */
  closing: string[];
  /** Group open state the user chose; falls back to the group's `collapsed`. */
  open: Record<string, boolean>;
};

export type Item =
  | { kind: "tab"; tab: Tab; depth: number }
  | { kind: "group"; group: Group; open: boolean; children: Item[] };

export type Scope = {
  windowId: string | null;
  profile: string | null;
  profileName: string;
  windowIndex: number;
  windowCount: number;
  tabs: Tab[];
};

export type VisualRow = { kind: "tab"; tab: Tab; depth: number }
  | { kind: "group"; group: Group; open: boolean; depth: number };

export type View = Scope & {
  rows: VisualRow[];
  positions: Map<string, number>;
  ids: Set<string>;
  hasCollapsed: boolean;
  activeId: string | null;
  tiles: Tab[];
  pinnedRows: Tab[];
  items: Item[];
  shown: number;
  total: number;
  filtering: boolean;
};

export function emptyUi(): Ui {
  return { filter: "", pending: null, settled: false, closing: [], open: {} };
}

function byOrder(tabs: Tab[]): Tab[] {
  return tabs
    .map((tab, at) => ({ tab, at }))
    .sort((a, b) => {
      const x = typeof a.tab.order === "number" ? a.tab.order : Number.MAX_SAFE_INTEGER;
      const y = typeof b.tab.order === "number" ? b.tab.order : Number.MAX_SAFE_INTEGER;
      return x - y || a.at - b.at;
    })
    .map((entry) => entry.tab);
}

/** Resolves which window the sidebar targets before reading its layout metadata. */
export function resolveWindow(all: Tab[], given: string | null, active: Tab | null): string | null {
  if (given) return given;
  if (active?.windowId) return active.windowId;
  return all[0]?.windowId ?? null;
}

/**
 * Picks the window and profile the sidebar shows: the given window (when provided),
 * else the window of the active tab, and that window's active profile.
 * If `layout` is present, its `profile` prevents empty profiles from falling back to another
 * profile's tabs, and its `tabIds` excludes hidden Peek tabs.
 */
export function scope(
  all: Tab[],
  given: string | null,
  active: Tab | null,
  closing: string[] = [],
  layout: WindowLayout | null = null,
  windows = [...new Set(all.map((tab) => tab.windowId))],
): Scope {
  const windowId = resolveWindow(all, given, active);
  const here = all.filter((tab) => tab.windowId === windowId);
  const front =
    here.find((tab) => tab.active) ?? (active && active.windowId === windowId ? active : null) ?? here[0] ?? null;
  const profile = layout?.profile ?? front?.profile ?? null;
  const profileTab = profile ? here.find((tab) => tab.profile === profile) : front;
  const gone = new Set(closing);
  const allowed = layout?.tabIds ? new Set(layout.tabIds) : null;
  const tabs = byOrder(
    here.filter((tab) => {
      if (tab.profile !== profile || gone.has(tab.id)) return false;
      if (allowed && !allowed.has(tab.id)) return false;
      return true;
    }),
  );
  return {
    windowId,
    profile,
    profileName: profileTab?.profileName || (front?.profile === profile && front.profileName) || profile || "",
    windowIndex: windowId === null ? 0 : Math.max(0, windows.indexOf(windowId)) + 1,
    windowCount: windows.length,
    tabs,
  };
}

export function terms(filter: string): string[] {
  return filter.toLowerCase().split(/\s+/).filter(Boolean);
}

export function matches(tab: Tab, words: string[]): boolean {
  if (words.length === 0) return true;
  const hay = `${tab.title ?? ""} ${tab.url ?? ""}`.toLowerCase();
  return words.every((word) => hay.includes(word));
}

/** The active tab as drawn: the optimistic press first, then the host's own flag. */
export function activeOf(tabs: Tab[], ui: Ui): string | null {
  if (ui.pending && tabs.some((tab) => tab.id === ui.pending)) return ui.pending;
  return tabs.find((tab) => tab.active)?.id ?? null;
}

export function isOpen(group: Group, ui: Ui): boolean {
  return Object.prototype.hasOwnProperty.call(ui.open, group.id) ? ui.open[group.id] : !group.collapsed;
}

type Entry = { tab: Tab } | { group: string };

function chainOf(groupId: string | null, groups: Map<string, Group>): string[] {
  const chain: string[] = [];
  let at = groupId;
  while (at && !chain.includes(at) && chain.length < 16) {
    chain.push(at);
    at = groups.get(at)?.parentId ?? null;
  }
  return chain;
}

function synthetic(id: string): Group {
  return { id, title: "", color: null, icon: null, collapsed: false, parentId: null };
}

/** Builds the group tree and regular rows in sidebar order. */
export function arrange(tabs: Tab[], groupList: Group[], ui: Ui, activeId: string | null): Item[] {
  const groups = new Map(groupList.map((group) => [group.id, group]));
  const kids = new Map<string | null, Entry[]>();
  const placed = new Set<string>();
  const push = (parent: string | null, entry: Entry) => {
    const list = kids.get(parent);
    if (list) list.push(entry);
    else kids.set(parent, [entry]);
  };
  for (const tab of tabs) {
    const chain = chainOf(tab.groupId, groups);
    push(chain[0] ?? null, { tab });
    chain.forEach((id, at) => {
      if (placed.has(id)) return;
      placed.add(id);
      if (!groups.has(id)) groups.set(id, synthetic(id));
      push(chain[at + 1] ?? null, { group: id });
    });
  }
  const words = terms(ui.filter);
  const filtering = words.length > 0;
  const build = (parent: string | null, depth: number): Item[] =>
    (kids.get(parent) ?? []).flatMap((entry): Item[] => {
      if ("tab" in entry) return matches(entry.tab, words) ? [{ kind: "tab", tab: entry.tab, depth }] : [];
      const group = groups.get(entry.group) as Group;
      const children = build(entry.group, 0);
      if (filtering) return children.length ? [{ kind: "group", group, open: true, children }] : [];
      const open = isOpen(group, ui);
      return [{ kind: "group", group, open, children: open ? children : keepActive(children, activeId) }];
    });
  return build(null, 0);
}

/** A closed group still shows its active tab, as the stock sidebar does. */
function keepActive(items: Item[], activeId: string | null): Item[] {
  if (!activeId) return [];
  for (const item of items) {
    if (item.kind === "tab" && item.tab.id === activeId) return [item];
    if (item.kind === "group") {
      const found = keepActive(item.children, activeId);
      if (found.length) return found;
    }
  }
  return [];
}

export function countTabs(items: Item[]): number {
  return items.reduce((sum, item) => sum + (item.kind === "tab" ? 1 : countTabs(item.children)), 0);
}

export function build(
  all: Tab[],
  layout: WindowLayout | null,
  ui: Ui,
  given: string | null,
  active: Tab | null,
  windows?: string[],
): View {
  const scoped = scope(all, given, active, ui.closing, layout, windows);
  const activeId = activeOf(scoped.tabs, ui);
  const words = terms(ui.filter);
  const tiles = scoped.tabs.filter((tab) => tab.pinKind === "tile" && matches(tab, words));
  const pinnedRows = scoped.tabs.filter((tab) => tab.pinKind === "row" && !tab.groupId && matches(tab, words));
  const rest = scoped.tabs.filter((tab) => tab.pinKind !== "tile" && !(tab.pinKind === "row" && !tab.groupId));
  const items = arrange(rest, layout?.groups ?? [], ui, activeId);
  const rows: VisualRow[] = [];
  const positions = new Map<string, number>();
  let hasCollapsed = false;
  const add = (tab: Tab, depth: number) => {
    positions.set(tab.id, rows.length);
    rows.push({ kind: "tab", tab, depth });
  };
  const flatten = (entries: Item[], depth: number) => {
    for (const entry of entries) {
      if (entry.kind === "tab") add(entry.tab, depth);
      else {
        if (!entry.open) hasCollapsed = true;
        rows.push({ kind: "group", group: entry.group, open: entry.open, depth });
        flatten(entry.children, depth + 1);
      }
    }
  };
  for (const tab of pinnedRows) add(tab, 0);
  flatten(items, 0);
  return {
    ...scoped,
    rows, positions, hasCollapsed,
    ids: new Set(scoped.tabs.map((tab) => tab.id)),
    activeId,
    tiles,
    pinnedRows,
    items,
    shown: tiles.length + positions.size,
    total: scoped.tabs.length,
    filtering: words.length > 0,
  };
}

/** Every tab the view shows, top to bottom (used for Enter-to-open). */
export function visibleOrder(view: View): Tab[] {
  const out: Tab[] = [...view.tiles, ...view.pinnedRows];
  const walk = (items: Item[]) => {
    for (const item of items) {
      if (item.kind === "tab") out.push(item.tab);
      else walk(item.children);
    }
  };
  walk(view.items);
  return out;
}

/** Only unpinned tabs get an inline close button; pins are kept on purpose. */
export function closable(tab: Tab): boolean {
  return !tab.pinKind;
}

/** Pluralized tab count label. */
export function countLabel(shown: number, total: number, filtering: boolean): string {
  const noun = total === 1 ? "tab" : "tabs";
  return filtering ? `${shown}/${total} ${noun}` : `${total} ${noun}`;
}

/** Props for the native `TabRow` / `PinnedTile` faces. */
export function face(tab: Tab, activeId: string | null) {
  return {
    id: tab.id,
    url: tab.url,
    title: tab.title,
    favicon: tab.favicon ?? null,
    active: tab.id === activeId,
    asleep: tab.asleep === true,
    discarded: tab.discarded === true,
    unloaded: tab.unloaded === true,
    audible: tab.audible === true,
    muted: tab.muted === true,
    unreadCount: tab.unreadCount ?? 0,
    pinKind: tab.pinKind ?? null,
    homeUrl: tab.homeUrl ?? null,
    hoverable: true,
  };
}

export const GROUP_COLORS = ["grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange", "none"];

export function groupColor(color: string | null): string | null {
  return color && GROUP_COLORS.includes(color) ? color : null;
}
