import type { Group, Tab, WindowLayout } from "../src/model.ts";
import type { Events, Host } from "../src/store.ts";

let order = 0;

export function tab(id: string, extra: Partial<Tab> = {}): Tab {
  return {
    id,
    windowId: "w1",
    url: `https://${id}.example/`,
    title: id.toUpperCase(),
    profile: "p1",
    profileName: "Personal",
    active: false,
    pinKind: null,
    groupId: null,
    order: order++,
    ...extra,
  };
}

export function group(id: string, extra: Partial<Group> = {}): Group {
  return { id, title: id, color: "blue", icon: null, collapsed: false, parentId: null, ...extra };
}

type Listener<T> = (payload: T) => void;

export function event<T>() {
  const listeners = new Set<Listener<T>>();
  return {
    on: (listener: Listener<T>) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    fire: (payload: T) => [...listeners].forEach((listener) => listener(payload)),
    count: () => listeners.size,
  };
}

export function fakeEvents() {
  return {
    opened: event<Tab>(),
    updated: event<Tab>(),
    closed: event<{ id: string }>(),
    activeChanged: event<Tab | null>(),
  };
}

export type Deferred = { resolve: () => void; reject: (error: Error) => void };

export type FakeHostOptions = {
  groups?: Record<string, Group[]>;
  profiles?: Record<string, string | null>;
  hiddenTabIds?: Record<string, string[]>;
};

/** A host whose activate/close calls stay pending until the test settles them. */
export function fakeHost(tabs: Tab[], groupsOrOpts: Record<string, Group[]> | FakeHostOptions = {}) {
  const opts: FakeHostOptions =
    "groups" in groupsOrOpts || "profiles" in groupsOrOpts || "hiddenTabIds" in groupsOrOpts
      ? (groupsOrOpts as FakeHostOptions)
      : { groups: groupsOrOpts as Record<string, Group[]> };
  const groups = opts.groups ?? {};
  const profiles = opts.profiles ?? {};
  const hiddenTabIds = opts.hiddenTabIds ?? {};
  const calls: string[] = [];
  const pending: Deferred[] = [];
  let layoutThrows = false;
  const counts = { tabs: 0, active: 0, layout: 0 };

  const host: Host = {
    tabs: () => {
      counts.tabs += 1;
      return tabs;
    },
    active: () => {
      counts.active += 1;
      const focused = tabs.find((t) => t.active && t.windowId === "w1") ?? tabs.find((t) => t.active);
      return focused ?? null;
    },
    layout: (windowId): WindowLayout | null => {
      counts.layout += 1;
      if (layoutThrows) throw new Error("layout refused");
      const here = tabs.filter((t) => t.windowId === windowId);
      const profile =
        windowId in profiles
          ? profiles[windowId]
          : (here.find((t) => t.active)?.profile ?? here[0]?.profile ?? null);
      const hidden = new Set(hiddenTabIds[windowId] ?? []);
      const visible = here.filter((t) => t.profile === profile && !hidden.has(t.id)).map((t) => t.id);
      return {
        profile,
        tabIds: visible,
        groups: groups[windowId] ?? [],
      };
    },
    activate: (id) => {
      calls.push(`activate ${id}`);
      return new Promise<void>((resolve, reject) => pending.push({ resolve, reject }));
    },
    close: (id) => {
      calls.push(`close ${id}`);
      return new Promise<void>((resolve, reject) => pending.push({ resolve, reject }));
    },
    open: async (url, windowId) => {
      calls.push(`open ${url} ${windowId}`);
      return "new";
    },
  };

  /** Moves the browser's active flag in a window, as the host would. */
  const makeActive = (id: string) => {
    const target = tabs.find((t) => t.id === id);
    if (!target) return null;
    for (const t of tabs) if (t.windowId === target.windowId) t.active = t.id === id;
    return target;
  };
  const remove = (id: string) => {
    const at = tabs.findIndex((t) => t.id === id);
    if (at >= 0) tabs.splice(at, 1);
  };
  return {
    host,
    calls,
    counts,
    pending,
    makeActive,
    remove,
    failLayout: () => {
      layoutThrows = true;
    },
  };
}

export const settle = () => new Promise((done) => setTimeout(done, 0));

export function asEvents(fired: ReturnType<typeof fakeEvents>): Events {
  return fired;
}
