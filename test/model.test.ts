import { test } from "node:test";
import assert from "node:assert/strict";
import { build, closable, countLabel, emptyUi, face, groupColor, scope, visibleOrder } from "../src/model.ts";
import type { Group, Item, WindowLayout } from "../src/model.ts";
import { group, tab } from "./helpers.ts";

const layoutOf = (groups: Group[] = [], extra: Partial<WindowLayout> = {}): WindowLayout => ({
  profile: null,
  tabIds: null,
  groups,
  ...extra,
});

test("scope keeps only the current window's tabs in its active profile, in tab order", () => {
  const b = tab("b", { order: 2 });
  const a = tab("a", { order: 0, active: true });
  const otherProfile = tab("work", { profile: "p2", profileName: "Work", order: 1 });
  const otherWindow = tab("w2", { windowId: "w2", order: 0, active: true });
  const result = scope([b, otherProfile, a, otherWindow], null, a);
  assert.equal(result.windowId, "w1");
  assert.equal(result.profile, "p1");
  assert.equal(result.profileName, "Personal");
  assert.equal(result.windowIndex, 1);
  assert.equal(result.windowCount, 2);
  assert.deepEqual(result.tabs.map((t) => t.id), ["a", "b"]);
});

test("an explicit windowId wins over the focused window, and closing tabs drop out", () => {
  const a = tab("a", { windowId: "w1", active: true });
  const c = tab("c", { windowId: "w2", active: true });
  const d = tab("d", { windowId: "w2" });
  const result = scope([a, c, d], "w2", a, ["d"]);
  assert.equal(result.windowId, "w2");
  assert.equal(result.windowIndex, 2);
  assert.deepEqual(result.tabs.map((t) => t.id), ["c"]);
});

test("layout profile prevents an empty profile from falling back to another profile's tabs", () => {
  const work = tab("work", { profile: "p2", profileName: "Work", active: false });
  const result = scope([work], "w1", null, [], layoutOf([], { profile: "p1", tabIds: [] }));
  assert.equal(result.profile, "p1");
  assert.deepEqual(result.tabs, []);
});

test("layout tabIds excludes hidden Peek tabs while keeping regular window tabs", () => {
  const a = tab("a", { active: true });
  const peek = tab("peek", { url: "https://peek.example/" });
  const result = scope([a, peek], "w1", a, [], layoutOf([], { profile: "p1", tabIds: ["a"] }));
  assert.deepEqual(result.tabs.map((t) => t.id), ["a"]);
});

test("scope handles a browser with no tabs", () => {
  const result = scope([], null, null);
  assert.equal(result.windowId, null);
  assert.equal(result.tabs.length, 0);
  assert.equal(result.windowCount, 0);
});

test("pinned tiles, pinned rows, groups and regular tabs land in their own sections", () => {
  const tile = tab("mail", { pinKind: "tile", homeUrl: "https://mail.example/" });
  const pinnedRow = tab("docs", { pinKind: "row", homeUrl: "https://docs.example/" });
  const inGroup = tab("pr", { groupId: "g1" });
  const regular = tab("news", { active: true });
  const view = build([regular, inGroup, pinnedRow, tile], layoutOf([group("g1", { title: "Work" })]), emptyUi(), null, regular);
  assert.deepEqual(view.tiles.map((t) => t.id), ["mail"]);
  assert.deepEqual(view.pinnedRows.map((t) => t.id), ["docs"]);
  assert.equal(view.items.length, 2);
  assert.equal(view.items[0].kind, "group");
  assert.equal(view.items[1].kind, "tab");
  assert.equal(view.shown, 4);
  assert.equal(view.total, 4);
  assert.deepEqual(visibleOrder(view).map((t) => t.id), ["mail", "docs", "pr", "news"]);
});

test("nested groups nest, unknown groups still render, and loops are cut", () => {
  const outer = group("outer", { title: "Outer" });
  const inner = group("inner", { title: "Inner", parentId: "outer" });
  const loopA = group("la", { title: "A", parentId: "lb" });
  const loopB = group("lb", { title: "B", parentId: "la" });
  const t1 = tab("t1", { groupId: "inner", active: true });
  const t2 = tab("t2", { groupId: "missing" });
  const t3 = tab("t3", { groupId: "la" });
  const view = build([t1, t2, t3], layoutOf([outer, inner, loopA, loopB]), emptyUi(), null, t1);
  const g0 = view.items[0] as Extract<Item, { kind: "group" }>;
  assert.equal(g0.group.id, "outer");
  assert.equal(g0.children[0].kind, "group");
  assert.equal((g0.children[0] as Extract<Item, { kind: "group" }>).group.id, "inner");
  assert.equal((view.items[1] as Extract<Item, { kind: "group" }>).group.id, "missing");
  assert.equal(view.shown, 3);
});

test("a collapsed group shows only its active tab, and the user's toggle wins over `collapsed`", () => {
  const g = group("g1", { collapsed: true });
  const a = tab("a", { groupId: "g1", active: true });
  const b = tab("b", { groupId: "g1" });
  const closed = build([a, b], layoutOf([g]), emptyUi(), null, a);
  const item = closed.items[0] as Extract<Item, { kind: "group" }>;
  assert.equal(item.open, false);
  assert.deepEqual(item.children.map((c) => c.kind === "tab" && c.tab.id), ["a"]);

  const opened = build([a, b], layoutOf([g]), { ...emptyUi(), open: { g1: true } }, null, a);
  const openItem = opened.items[0] as Extract<Item, { kind: "group" }>;
  assert.equal(openItem.open, true);
  assert.equal(openItem.children.length, 2);
});

test("filtering matches every word in title or URL, case-insensitively, and opens matching groups", () => {
  const g = group("g1", { collapsed: true });
  const a = tab("a", { title: "GitHub Pull Requests", url: "https://github.com/org/repo", groupId: "g1" });
  const b = tab("b", { title: "Docs", url: "https://docs.example/", active: true });
  const ui = { ...emptyUi(), filter: "  GITHUB   repo " };
  const view = build([a, b], layoutOf([g]), ui, null, b);
  assert.equal(view.filtering, true);
  assert.equal(view.shown, 1);
  assert.equal(view.total, 2);
  const entry = view.items[0] as Extract<Item, { kind: "group" }>;
  assert.equal(entry.open, true);
  assert.deepEqual(visibleOrder(view).map((t) => t.id), ["a"]);
});

test("the optimistic press is drawn active before the host agrees", () => {
  const a = tab("a", { active: true });
  const b = tab("b");
  const view = build([a, b], null, { ...emptyUi(), pending: "b" }, null, a);
  assert.equal(view.activeId, "b");
  assert.equal(face(b, view.activeId).active, true);
  assert.equal(face(a, view.activeId).active, false);
});

test("countLabel pluralizes singular and plural counts cleanly", () => {
  assert.equal(countLabel(0, 0, false), "0 tabs");
  assert.equal(countLabel(1, 1, false), "1 tab");
  assert.equal(countLabel(2, 2, false), "2 tabs");
  assert.equal(countLabel(1, 1, true), "1/1 tab");
  assert.equal(countLabel(1, 5, true), "1/5 tabs");
});

test("only unpinned tabs are closable, and faces carry the sleeping, audio and muted state", () => {
  const sleeping = tab("s", { asleep: true, audible: true, muted: true, unreadCount: 4 });
  const pinned = tab("p", { pinKind: "row" });
  assert.equal(closable(sleeping), true);
  assert.equal(closable(pinned), false);
  const props = face(sleeping, null);
  assert.equal(props.asleep, true);
  assert.equal(props.audible, true);
  assert.equal(props.muted, true);
  assert.equal(props.unreadCount, 4);
});

test("group colors pass through only when the widget knows them", () => {
  assert.equal(groupColor("blue"), "blue");
  assert.equal(groupColor("magenta"), null);
  assert.equal(groupColor(null), null);
});
