import { test } from "node:test";
import assert from "node:assert/strict";
import { Sidebar } from "../src/store.ts";
import { asEvents, fakeEvents, fakeHost, group, settle, tab } from "./helpers.ts";

test("mouse-down moves the highlight on the very first render with zero extra host reads on confirm", async () => {
  const a = tab("a", { active: true });
  const b = tab("b");
  const { host, calls, counts, pending, makeActive } = fakeHost([a, b]);
  const events = fakeEvents();
  let renders = 0;
  const sidebar = new Sidebar(host, () => {
    renders += 1;
  });
  sidebar.wire(asEvents(events));
  assert.equal(sidebar.view().activeId, "a");
  const initialTabsReads = counts.tabs;
  const initialLayoutReads = counts.layout;

  sidebar.pressRow("b");
  assert.equal(sidebar.view().activeId, "b", "highlight moves before host responds");
  assert.equal(renders, 1);
  assert.deepEqual(calls, ["activate b"]);

  // Simulate full 3-event Ardia batch on ActivateTab: updated(old), updated(new), activeChanged(new)
  makeActive("b");
  events.updated.fire({ ...a });
  events.updated.fire({ ...b });
  events.activeChanged.fire({ ...b });
  pending[0].resolve();
  await settle();

  assert.equal(sidebar.view().activeId, "b");
  assert.equal(sidebar.ui.pending, null);
  assert.equal(renders, 1, "no redundant re-renders when host confirms optimistic activation");
  assert.equal(counts.tabs, initialTabsReads, "no extra list() calls on tab switch");
  assert.equal(counts.layout, initialLayoutReads, "no extra layout() calls on tab switch");
});

test("pressing the tab that is already active does nothing", () => {
  const a = tab("a", { active: true });
  const { host, calls } = fakeHost([a]);
  const sidebar = new Sidebar(host);
  sidebar.pressRow("a");
  assert.deepEqual(calls, []);
});

test("a stale event for an earlier tab doesn't undo a newer press", async () => {
  const a = tab("a", { active: true });
  const b = tab("b");
  const c = tab("c");
  const { host, pending, makeActive } = fakeHost([a, b, c]);
  const events = fakeEvents();
  const sidebar = new Sidebar(host);
  sidebar.wire(asEvents(events));

  sidebar.pressRow("b");
  sidebar.pressRow("c");
  assert.equal(sidebar.view().activeId, "c");

  events.activeChanged.fire({ ...makeActive("b")! });
  assert.equal(sidebar.view().activeId, "c", "stale event ignored while c is in flight");

  events.activeChanged.fire({ ...makeActive("c")! });
  pending[0].resolve();
  pending[1].resolve();
  await settle();
  assert.equal(sidebar.view().activeId, "c");
  assert.equal(sidebar.ui.pending, null);
});

test("once the host has answered, its next event wins even if it disagrees", async () => {
  const a = tab("a", { active: true });
  const b = tab("b");
  const c = tab("c");
  const { host, pending, makeActive } = fakeHost([a, b, c]);
  const events = fakeEvents();
  const sidebar = new Sidebar(host);
  sidebar.wire(asEvents(events));

  sidebar.pressRow("b");
  pending[0].resolve();
  await settle();
  assert.equal(sidebar.ui.settled, true);

  events.activeChanged.fire({ ...makeActive("c")! });
  assert.equal(sidebar.view().activeId, "c");
  assert.equal(sidebar.ui.pending, null);
});

test("a failed activation rolls the highlight back to the real active tab", async () => {
  const a = tab("a", { active: true });
  const b = tab("b");
  const { host, pending } = fakeHost([a, b]);
  const sidebar = new Sidebar(host);

  sidebar.pressRow("b");
  assert.equal(sidebar.view().activeId, "b");
  pending[0].reject(new Error("gone"));
  await settle();
  assert.equal(sidebar.view().activeId, "a");
  assert.equal(sidebar.ui.pending, null);
});

test("a failure for an older press leaves a newer press alone", async () => {
  const a = tab("a", { active: true });
  const b = tab("b");
  const c = tab("c");
  const { host, pending } = fakeHost([a, b, c]);
  const sidebar = new Sidebar(host);

  sidebar.pressRow("b");
  sidebar.pressRow("c");
  pending[0].reject(new Error("first failed"));
  await settle();
  assert.equal(sidebar.view().activeId, "c");
  assert.equal(sidebar.ui.pending, "c");
});

test("unfocused-window activation clears pending when `updated` sets `active: true`", async () => {
  const w1a = tab("w1a", { windowId: "w1", active: true });
  const w2a = tab("w2a", { windowId: "w2", active: true });
  const w2b = tab("w2b", { windowId: "w2", active: false });
  const { host, pending, makeActive } = fakeHost([w1a, w2a, w2b]);
  const events = fakeEvents();
  const sidebar = new Sidebar(host);
  sidebar.wire(asEvents(events));
  assert.equal(sidebar.view("w2").activeId, "w2a");

  sidebar.pressRow("w2b", "w2");
  assert.equal(sidebar.view("w2").activeId, "w2b");
  // TabWatch only emits `updated` (not `activeChanged`) for unfocused windows.
  makeActive("w2b");
  events.updated.fire({ ...w2a });
  events.updated.fire({ ...w2b });
  pending[0].resolve();
  await settle();
  assert.equal(sidebar.ui.pending, null);
  assert.equal(sidebar.view("w2").activeId, "w2b");
});

test("pressing close never activates the row when underlying mouse-down fires in the same click", () => {
  const a = tab("a", { active: true });
  const b = tab("b");
  const { host, calls } = fakeHost([a, b]);
  const sidebar = new Sidebar(host);

  sidebar.pressClose("b");
  sidebar.pressRow("b");
  assert.deepEqual(calls, ["close b"]);
});

test("closing the active tab hides it without guessing the wrong neighbour, then shows host choice", async () => {
  const a = tab("a", { active: true });
  const b = tab("b");
  const c = tab("c");
  const { host, pending, makeActive, remove } = fakeHost([a, b, c]);
  const events = fakeEvents();
  const sidebar = new Sidebar(host);
  sidebar.wire(asEvents(events));

  sidebar.pressClose("a");
  assert.deepEqual(sidebar.view().tabs.map((t) => t.id), ["b", "c"]);
  assert.equal(sidebar.view().activeId, null, "does not guess neighbour when PreviouslyActive may pick c");

  remove("a");
  makeActive("c");
  events.closed.fire({ id: "a" });
  events.activeChanged.fire({ ...c });
  pending[0].resolve();
  await settle();
  assert.equal(sidebar.view().activeId, "c");
});

test("closing a tab in a pinned group that unloads instead of closing reappears on resolve", async () => {
  const a = tab("a", { active: true });
  const pg = tab("pg", { groupId: "g1" });
  const { host, pending } = fakeHost([a, pg], { groups: { w1: [group("g1", { pinned: true })] } });
  const sidebar = new Sidebar(host);

  sidebar.pressClose("pg");
  assert.deepEqual(sidebar.view().tabs.map((t) => t.id), ["a"]);

  // Host unloads the tab instead of removing it: no `closed` event fires, promise resolves.
  pg.unloaded = true;
  pending[0].resolve();
  await settle();
  assert.deepEqual(sidebar.view().tabs.map((t) => t.id), ["a", "pg"]);
  assert.equal(sidebar.view().tabs[1].unloaded, true);
  assert.deepEqual(sidebar.ui.closing, []);
});

test("a failed close brings the row back without swallowing the next press or clobbering a newer activation", async () => {
  const a = tab("a", { active: true });
  const b = tab("b");
  const c = tab("c");
  const { host, calls, pending } = fakeHost([a, b, c]);
  const sidebar = new Sidebar(host);

  sidebar.pressClose("b");
  assert.equal(sidebar.view().total, 2);

  // User clicks c while close(b) is still in flight
  sidebar.pressRow("c");
  assert.equal(sidebar.view().activeId, "c");

  pending[0].reject(new Error("blocked by beforeunload"));
  await settle();
  assert.equal(sidebar.view().total, 3, "b is back");
  assert.equal(sidebar.view().activeId, "c", "failed close did not clobber newer pending activation");

  // Next click on b must work immediately (no stuck swallow)
  sidebar.pressRow("b");
  assert.equal(sidebar.view().activeId, "b");
  assert.deepEqual(calls, ["close b", "activate c", "activate b"]);
});

test("rapidly closing a tab does not clear a newer pending activation via a stale closing-tab activeChanged", () => {
  const a = tab("a", { active: true });
  const b = tab("b");
  const c = tab("c");
  const { host, makeActive } = fakeHost([a, b, c]);
  const events = fakeEvents();
  const sidebar = new Sidebar(host);
  sidebar.wire(asEvents(events));

  sidebar.pressClose("a");
  sidebar.pressClose("b");
  sidebar.pressRow("c");
  events.activeChanged.fire({ ...makeActive("b")! });
  assert.equal(sidebar.view().activeId, "c");
});

test("filtering is synchronous and Enter opens the first match", () => {
  const a = tab("a", { title: "Alpha", active: true });
  const b = tab("b", { title: "Beta" });
  const { host, calls } = fakeHost([a, b]);
  const sidebar = new Sidebar(host);

  sidebar.setFilter("bet");
  assert.equal(sidebar.view().shown, 1);
  sidebar.submit();
  assert.equal(sidebar.view().activeId, "b");
  assert.deepEqual(calls, ["activate b"]);
});

test("group toggles are instant and ignored while filtering", () => {
  const g = group("g1", { collapsed: false });
  const a = tab("a", { groupId: "g1", active: true });
  const b = tab("b", { groupId: "g1" });
  const { host } = fakeHost([a, b], { groups: { w1: [g] } });
  const sidebar = new Sidebar(host);

  sidebar.setFilter("a");
  sidebar.toggleGroup("g1", false);
  assert.equal(sidebar.ui.open.g1, undefined, "filtering does not mutate collapsed state");

  sidebar.setFilter("");
  sidebar.toggleGroup("g1", false);
  assert.equal(sidebar.view().items[0].kind === "group" && sidebar.view().items[0].open, false);
  sidebar.toggleGroup("g1", true);
  assert.equal(sidebar.view().items[0].kind === "group" && sidebar.view().items[0].open, true);
});

test("view() resolves groups from windows[0] even when active() is null", () => {
  const g = group("g1", { title: "Saved" });
  const a = tab("a", { groupId: "g1", active: false });
  const { host } = fakeHost([a], { groups: { w1: [g] } });
  const sidebar = new Sidebar(host);
  const view = sidebar.view();
  assert.equal(view.items[0].kind, "group");
  assert.equal(view.items[0].kind === "group" && view.items[0].group.title, "Saved");
});

test("a window whose layout can't be read still lists its grouped tabs", () => {
  const a = tab("a", { groupId: "g1", active: true });
  const { host, failLayout } = fakeHost([a]);
  failLayout();
  const sidebar = new Sidebar(host);
  assert.equal(sidebar.view().shown, 1);
});

test("new tab opens in the sidebar's window", () => {
  const a = tab("a", { windowId: "w2", active: true });
  const { host, calls } = fakeHost([a]);
  const sidebar = new Sidebar(host);
  sidebar.newTab();
  assert.deepEqual(calls, ["open ardia://newtab w2"]);
});

test("unrelated background-window updates do not trigger re-renders or layout reads", () => {
  const a = tab("a", { windowId: "w1", active: true });
  const other = tab("other", { windowId: "w2", active: false });
  const { host, counts } = fakeHost([a, other]);
  const events = fakeEvents();
  let renders = 0;
  const sidebar = new Sidebar(host, () => {
    renders += 1;
  });
  sidebar.wire(asEvents(events));
  sidebar.view("w1");
  const layoutBefore = counts.layout;

  events.updated.fire({ ...other, title: "Updated Elsewhere" });
  assert.equal(renders, 0, "other-window update does not re-render focused window");
  assert.equal(counts.layout, layoutBefore, "other-window update does not query layout()");
});

test("wiring once and disposing unsubscribes every listener cleanly", () => {
  const a = tab("a", { active: true });
  const { host } = fakeHost([a]);
  const events = fakeEvents();
  const sidebar = new Sidebar(host);
  assert.equal(sidebar.wire(asEvents(events)), true);
  assert.equal(sidebar.wire(asEvents(events)), false);
  assert.equal(events.activeChanged.count(), 1);
  assert.equal(events.opened.count(), 1);
  assert.equal(events.updated.count(), 1);
  assert.equal(events.closed.count(), 1);

  sidebar.dispose();
  assert.equal(events.activeChanged.count(), 0);
  assert.equal(events.opened.count(), 0);
  assert.equal(events.updated.count(), 0);
  assert.equal(events.closed.count(), 0);
});

test("a null active event invalidates the profile even on successive empty profiles", () => {
  const profiles = { w1: "p1" };
  const { host, counts } = fakeHost([tab("a", { active: true })], { profiles });
  const sidebar = new Sidebar(host);
  assert.equal(sidebar.view().profileName, "Personal");
  for (const profile of ["p2", "p3"]) {
    profiles.w1 = profile;
    sidebar.onActiveChanged(null);
    const view = sidebar.view();
    assert.equal(view.profileName, profile);
    assert.equal(view.total, 0);
    assert.equal(sidebar.view(), view);
  }
  assert.equal(counts.layout, 3);
});

test("a move invalidates both windows and notifies from either side", () => {
  for (const visible of ["w1", "w2"]) {
    const a = tab("a", { active: true });
    const b = tab("b");
    const { host, counts } = fakeHost([a, b, tab("c", { windowId: "w2" })]);
    let renders = 0;
    const sidebar = new Sidebar(host, () => renders++);
    sidebar.view("w1");
    sidebar.view("w2");
    sidebar.view(visible);
    b.windowId = "w2";
    sidebar.onUpdated(b);
    assert.equal(renders, 1);
    assert.equal(sidebar.view("w1").ids.has("b"), false);
    assert.equal(sidebar.view("w2").ids.has("b"), true);
    assert.equal(counts.layout, 4);
  }
});

test("confirmation never swallows profile, home URL or pin changes", () => {
  for (const change of [{ profileName: "Renamed" }, { homeUrl: "https://home.example" }, { pinned: true }]) {
    const b = tab("b");
    const { host } = fakeHost([tab("a", { active: true }), b]);
    let renders = 0;
    const sidebar = new Sidebar(host, () => renders++);
    sidebar.pressRow("b");
    sidebar.onUpdated({ ...b, active: true, ...change });
    assert.equal(renders, 2);
    assert.deepEqual(sidebar.view().tabs.find((t) => t.id === "b"), { ...b, active: true, ...change });
  }
});

test("face patches reuse row order, remove old optional flags and re-evaluate search", () => {
  const a = tab("a", { active: true, loading: true });
  const { host, counts } = fakeHost([a]);
  const sidebar = new Sidebar(host);
  const initial = sidebar.view();
  const next = { ...a, title: "Updated" };
  delete next.loading;
  sidebar.onUpdated(next);
  assert.equal(sidebar.view().rows, initial.rows);
  assert.equal(sidebar.view().tabs[0].loading, undefined);
  sidebar.setFilter("Updated");
  assert.equal(sidebar.view().shown, 1);
  sidebar.onUpdated(a);
  assert.equal(sidebar.view().shown, 0);
  assert.equal(counts.layout, 1);
});

test("promoting a Peek tab from order: null invalidates layout and shows the row", () => {
  const a = tab("a", { active: true, order: 0 });
  const peek = tab("p", { order: null, title: "Peek preview" });
  let layoutIds = ["a"];
  const { host: base } = fakeHost([a]);
  const host = {
    ...base,
    layout: () => ({ profile: "p1", tabIds: layoutIds, groups: [] }),
  };
  let renders = 0;
  const sidebar = new Sidebar(host, () => renders++);
  assert.deepEqual(sidebar.view().tabs.map((t) => t.id), ["a"]);

  // Peek tab opens with order: null and is excluded by layout().tabIds
  sidebar.onOpened(peek);
  assert.deepEqual(sidebar.view().tabs.map((t) => t.id), ["a"]);

  // Promoting only changes order from null -> 1 and adds it to layout().tabIds
  layoutIds = ["a", "p"];
  const before = renders;
  sidebar.onUpdated({ ...peek, order: 1 });
  assert.equal(renders, before + 1);
  assert.deepEqual(sidebar.view().tabs.map((t) => t.id), ["a", "p"]);
});

test("cross-window activeChanged updates the sidebar even while a press is pending", () => {
  const a = tab("a", { windowId: "w1", active: true });
  const b = tab("b", { windowId: "w1" });
  const c = tab("c", { windowId: "w2", active: true });
  const { host } = fakeHost([a, b, c]);
  let renders = 0;
  const sidebar = new Sidebar(host, () => renders++);
  assert.equal(sidebar.view().windowId, "w1");

  sidebar.pressRow("b");
  assert.equal(renders, 1);
  sidebar.onActiveChanged(c);
  assert.equal(renders, 2);
  assert.equal(sidebar.view().windowId, "w2");
  assert.equal(sidebar.view().activeId, "c");
});
