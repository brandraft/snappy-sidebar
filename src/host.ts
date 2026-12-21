// The only file that touches Ardia's host modules. Everything else is plain, testable TypeScript.
import { activate, active, activeChanged, close, closed, layout, list, open, opened, updated } from "ardia/tabs";
import type { Events, Host, WindowLayout } from "./store.ts";

export const host: Host = {
  tabs: () => list(),
  active: () => active(),
  layout: (windowId: string): WindowLayout | null => {
    const raw = layout({ windowId });
    if (!raw) return null;
    return {
      profile: typeof raw.profile === "string" ? raw.profile : null,
      tabIds: Array.isArray(raw.tabs) ? raw.tabs.map((t: { id: string }) => t.id) : null,
      groups: Array.isArray(raw.groups) ? raw.groups : [],
    };
  },
  activate: (tabId: string) => activate(tabId),
  close: (tabId: string) => close(tabId),
  open: (url: string, windowId: string | null) => open(url, windowId ? { windowId } : {}),
};

export const events: Events = { opened, updated, closed, activeChanged };
