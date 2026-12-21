// Per-view sidebar state and incremental host wiring. Host access is injected for unit tests.
import { NEW_TAB_URL, build, emptyUi } from "./model.ts";
import type { Tab, Ui, View, WindowLayout } from "./model.ts";
export type { WindowLayout } from "./model.ts";

export type Host = {
  /** `ardia/tabs` list() (sync). Called on initial mount and error/close reconciliation only. */
  tabs: () => Tab[];
  /** `ardia/tabs` active() (sync). */
  active: () => Tab | null;
  /** `ardia/tabs` layout({ windowId }) (sync; may throw). Read lazily for the scoped window only. */
  layout: (windowId: string) => WindowLayout | null;
  activate: (tabId: string) => Promise<void>;
  close: (tabId: string) => Promise<void>;
  open: (url: string, windowId: string | null) => Promise<string | null>;
};

export type EventLike<T> = { on: (listener: (payload: T) => void) => unknown };
export type Events = {
  opened: EventLike<Tab>;
  updated: EventLike<Tab>;
  closed: EventLike<{ id: string }>;
  activeChanged: EventLike<Tab | null>;
};

export class Sidebar {
  ui: Ui = emptyUi();
  private tabs = new Map<string, Tab>();
  private windows = new Map<string, Set<string>>();
  private selected = new Map<string, Tab>();
  private revision = 0;
  private cached: { revision: number; view: View } | null = null;
  active: Tab | null = null;
  layouts = new Map<string, WindowLayout | null>();
  staleLayouts = new Set<string>();
  unsubscribe: Array<() => void> = [];
  wired = false;
  lastWindowId: string | null = null;
  private notify: () => void;
  readonly host: Host;

  constructor(host: Host, notify: () => void = () => {}) {
    this.host = host;
    this.notify = notify;
    this.syncFromHost();
  }

  setNotify(notify: () => void): void {
    this.notify = notify;
  }

  /** Full resync from host (initial load, close settlement, or error rollback). */
  syncFromHost(): void {
    this.revision++;
    this.tabs.clear();
    this.windows.clear();
    this.selected.clear();
    let tabs: Tab[];
    try {
      tabs = this.host.tabs() ?? [];
    } catch {
      tabs = [];
    }
    for (const tab of tabs) this.put({ ...tab });
    try {
      const current = this.host.active();
      this.active = current ? { ...current } : null;
    } catch {
      this.active = null;
    }
    const live = this.tabs;
    this.ui.closing = this.ui.closing.filter((id) => live.has(id));
    if (this.ui.pending && !live.has(this.ui.pending)) this.clearPending();
    this.layouts.clear();
    this.staleLayouts.clear();
  }

  private ensureLayout(windowId: string | null): WindowLayout | null {
    if (!windowId) return null;
    if (!this.layouts.has(windowId) || this.staleLayouts.has(windowId)) {
      this.staleLayouts.delete(windowId);
      try {
        this.layouts.set(windowId, this.host.layout(windowId) ?? null);
      } catch {
        this.layouts.set(windowId, null);
      }
    }
    return this.layouts.get(windowId) ?? null;
  }

  view(windowId: string | null = null): View {
    const target = windowId ?? this.active?.windowId ?? this.lastWindowId ?? this.windows.keys().next().value ?? null;
    this.lastWindowId = target;
    if (this.cached?.revision === this.revision && this.cached.view.windowId === target) return this.cached.view;
    const ids = target ? this.windows.get(target) : undefined;
    const here = ids ? Array.from(ids, (id) => this.tabs.get(id)!) : [];
    const view = build(here, this.ensureLayout(target), this.ui, target, this.active, [...this.windows.keys()]);
    this.cached = { revision: this.revision, view };
    return view;
  }

  emit(): void {
    this.revision++;
    this.notify();
  }

  private detach(tab: Tab): void {
    const ids = this.windows.get(tab.windowId)!;
    ids.delete(tab.id);
    if (!ids.size) this.windows.delete(tab.windowId);
    if (this.selected.get(tab.windowId)?.id === tab.id) this.selected.delete(tab.windowId);
  }

  private put(tab: Tab): void {
    const prev = this.tabs.get(tab.id);
    if (prev && prev.windowId !== tab.windowId) {
      this.detach(prev);
      this.staleLayouts.add(prev.windowId);
      this.staleLayouts.add(tab.windowId);
    }
    let ids = this.windows.get(tab.windowId);
    if (!ids) {
      ids = new Set();
      this.windows.set(tab.windowId, ids);
    }
    ids.add(tab.id);
    this.tabs.set(tab.id, tab);
    const old = this.selected.get(tab.windowId);
    if (tab.active) {
      if (old && old.id !== tab.id) old.active = false;
      this.selected.set(tab.windowId, tab);
    } else if (old?.id === tab.id) this.selected.delete(tab.windowId);
  }

  private clearPending(): void {
    this.ui.pending = null;
    this.ui.settled = false;
  }

  /** Primary mouse-down on a row or tile: highlight now, ask the host after. */
  pressRow(tabId: string, windowId: string | null = null): void {
    this.activate(tabId, windowId);
  }

  activate(tabId: string, windowId: string | null = null): void {
    if (this.ui.closing.includes(tabId)) return;
    const view = this.view(windowId);
    if (!view.ids.has(tabId) || view.activeId === tabId) return;
    this.ui.pending = tabId;
    this.ui.settled = false;
    // Only collapsed groups can change membership when the active highlight moves.
    this.revision++;
    if (!view.hasCollapsed) this.cached = { revision: this.revision, view: { ...view, activeId: tabId } };
    this.notify();
    this.host.activate(tabId).then(
      () => {
        if (this.ui.pending !== tabId) return;
        const confirmed = this.active?.id === tabId || this.tabs.get(tabId)?.active;
        if (confirmed) this.clearPending();
        else this.ui.settled = true;
      },
      () => {
        if (this.ui.pending !== tabId) return;
        this.clearPending();
        this.syncFromHost();
        this.emit();
      },
    );
  }

  /**
   * Close button press. Adds `tabId` to `ui.closing` synchronously before any underlying row
   * mouse-down handler fires in the same gesture, so `pressRow` is always ignored for this tab.
   */
  pressClose(tabId: string, windowId: string | null = null): void {
    this.close(tabId, windowId);
  }

  close(tabId: string, windowId: string | null = null): void {
    if (this.ui.closing.includes(tabId)) return;
    const view = this.view(windowId);
    if (!view.ids.has(tabId)) return;
    this.ui.closing = [...this.ui.closing, tabId];
    if (this.ui.pending === tabId) this.clearPending();
    this.emit();
    this.host.close(tabId).then(
      () => {
        // Tabs in a pinned group may unload instead of closing (no `closed` event fires).
        // Drop from `closing` and resync so unloaded tabs reappear instead of vanishing forever.
        const stillClosing = this.ui.closing.includes(tabId);
        this.ui.closing = this.ui.closing.filter((id) => id !== tabId);
        if (stillClosing) {
          this.syncFromHost();
          this.emit();
        }
      },
      () => {
        this.ui.closing = this.ui.closing.filter((id) => id !== tabId);
        this.syncFromHost();
        this.emit();
      },
    );
  }

  setFilter(value: string): void {
    const next = typeof value === "string" ? value : "";
    if (next === this.ui.filter) return;
    this.ui.filter = next;
    this.emit();
  }

  /** Enter in the filter opens the first match. */
  submit(windowId: string | null = null): void {
    const view = this.view(windowId);
    const first = view.tiles[0] ?? view.rows.find((row) => row.kind === "tab")?.tab;
    if (first) this.activate(first.id, windowId);
  }

  toggleGroup(groupId: string, open: boolean): void {
    if (this.ui.filter.trim().length > 0) return;
    this.ui.open = { ...this.ui.open, [groupId]: open === true };
    this.emit();
  }

  newTab(windowId: string | null = null): void {
    const target = windowId ?? this.active?.windowId ?? this.lastWindowId;
    this.host.open(NEW_TAB_URL, target).catch(() => {});
  }

  private affectsView(windowId: string | null): boolean {
    if (!this.lastWindowId || !windowId) return true;
    return windowId === this.lastWindowId;
  }

  onOpened(tab: Tab): void {
    if (!tab?.id) return;
    const copy = { ...tab };
    this.put(copy);
    if (copy.active && (!this.active || this.active.windowId === copy.windowId)) this.active = copy;
    this.staleLayouts.add(copy.windowId);
    this.revision++;
    if (this.affectsView(copy.windowId)) this.notify();
  }

  onUpdated(tab: Tab): void {
    if (!tab?.id) return;
    const prev = this.tabs.get(tab.id) ?? null;
    const simple = prev !== null && onlyActiveChanged(prev, tab);
    // A native face update cannot change row membership or order outside search.
    // Patch the shared record so the next snapshot reuses the existing arrangement.
    if (prev && !simple && !this.ui.filter && prev.active === tab.active &&
        prev.windowId === tab.windowId && prev.profile === tab.profile &&
        prev.profileName === tab.profileName && prev.order === tab.order &&
        prev.groupId === tab.groupId && prev.pinKind === tab.pinKind && prev.pinned === tab.pinned) {
      for (const key of Object.keys(prev) as (keyof Tab)[]) {
        if (!(key in tab)) delete prev[key];
      }
      Object.assign(prev, tab);
      if (this.active?.id === prev.id) this.active = prev;
      if (this.affectsView(prev.windowId)) {
        this.revision++;
        if (this.cached?.revision === this.revision - 1) this.cached.revision = this.revision;
        this.notify();
      }
      return;
    }
    // Keep cached row references current during a confirmation batch.
    const copy = simple ? prev : { ...tab };
    const windowChanged = prev !== null && prev.windowId !== copy.windowId;
    const wasActive = prev?.active;
    copy.active = tab.active;
    this.put(copy);
    if (this.active?.id === copy.id || (copy.active && this.active?.windowId === copy.windowId)) {
      this.active = copy;
    }

    const layout = this.layouts.get(copy.windowId);
    if (!prev || windowChanged || prev.groupId !== copy.groupId || prev.pinKind !== copy.pinKind ||
        prev.profile !== copy.profile || (prev.order === null) !== (copy.order === null) ||
        (copy.active && layout?.profile && layout.profile !== copy.profile)) {
      this.staleLayouts.add(copy.windowId);
    }
    const confirmed = this.ui.pending === copy.id && copy.active;
    if (confirmed) this.clearPending();
    if (simple && !this.staleLayouts.has(copy.windowId) &&
        (confirmed || wasActive === copy.active || (this.ui.pending && !copy.active))) return;

    if (this.affectsView(copy.windowId) || (windowChanged && this.affectsView(prev.windowId))) this.emit();
    else if (windowChanged || !prev) this.revision++;
  }

  onClosed(id: string): void {
    if (!id) return;
    const removed = this.tabs.get(id);
    if (removed) {
      this.detach(removed);
      this.tabs.delete(id);
      this.staleLayouts.add(removed.windowId);
    }
    const wasClosing = this.ui.closing.includes(id);
    if (wasClosing) this.ui.closing = this.ui.closing.filter((known) => known !== id);
    if (this.ui.pending === id) this.clearPending();
    if (this.active?.id === id) this.active = null;
    this.revision++;
    if (!wasClosing && (!removed || this.affectsView(removed.windowId))) this.notify();
  }

  onActiveChanged(tab: Tab | null): void {
    const prevWindow = this.active?.windowId ?? null;
    if (!tab) {
      for (const id of [prevWindow, this.lastWindowId]) {
        if (id) this.staleLayouts.add(id);
      }
      const selected = prevWindow && this.selected.get(prevWindow);
      if (selected) {
        selected.active = false;
        this.selected.delete(selected.windowId);
      }
      this.active = null;
      this.clearPending();
      this.emit();
      return;
    }

    const prev = this.tabs.get(tab.id);
    const simple = !!prev && onlyActiveChanged(prev, tab);
    const sameScope = tab.windowId === prevWindow && tab.profile === this.active?.profile;
    const alreadyActive = sameScope && this.active?.id === tab.id && prev?.active;
    const next = simple ? prev : { ...tab };
    next.active = true;
    this.put(next);
    this.active = next;
    if (!sameScope || !prev || prev.groupId !== next.groupId || prev.pinKind !== next.pinKind) {
      this.staleLayouts.add(next.windowId);
    }

    const confirmed = this.ui.pending === next.id;
    if (this.ui.pending) {
      if (this.ui.closing.includes(next.id)) return;
      if (confirmed || this.ui.settled) this.clearPending();
      else if (sameScope) return;
    } else if (alreadyActive && simple && !this.staleLayouts.has(next.windowId)) return;
    if (confirmed && simple && sameScope && !this.staleLayouts.has(next.windowId)) return;
    this.emit();
  }

  /** Subscribes to host events. Inside a view render, `ardia-shell` tracks these in `view.subs`. */
  wire(events: Events): boolean {
    if (this.wired) return false;
    this.wired = true;
    const keep = (off: unknown) => {
      if (typeof off === "function") this.unsubscribe.push(off as () => void);
    };
    keep(events.activeChanged.on((tab) => this.onActiveChanged(tab)));
    keep(events.opened.on((tab) => this.onOpened(tab)));
    keep(events.updated.on((tab) => this.onUpdated(tab)));
    keep(events.closed.on((event) => this.onClosed(event?.id)));
    return true;
  }

  dispose(): void {
    for (const off of this.unsubscribe.splice(0)) {
      try {
        off();
      } catch {
        // already unsubscribed
      }
    }
    this.wired = false;
  }
}

function onlyActiveChanged(a: Tab, b: Tab): boolean {
  return (
    a.id === b.id &&
    a.windowId === b.windowId &&
    a.url === b.url &&
    a.title === b.title &&
    a.profile === b.profile &&
    a.profileName === b.profileName &&
    a.homeUrl === b.homeUrl &&
    a.pinned === b.pinned &&
    a.pinKind === b.pinKind &&
    a.groupId === b.groupId &&
    a.order === b.order &&
    a.favicon === b.favicon &&
    a.loading === b.loading &&
    a.audible === b.audible &&
    a.muted === b.muted &&
    a.discarded === b.discarded &&
    a.asleep === b.asleep &&
    a.unloaded === b.unloaded &&
    a.unreadCount === b.unreadCount
  );
}
