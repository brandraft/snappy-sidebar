import { test } from "node:test";
import assert from "node:assert/strict";
import { Sidebar } from "../src/store.ts";
import { Viewport, STRIDE } from "../src/viewport.ts";
import { fakeHost, group, tab } from "./helpers.ts";

test("500 tabs: optimistic switch through host confirmation", async (t) => {
  const tabs = Array.from({ length: 500 }, (_, i) => tab(String(i), { active: i === 0 }));
  const other = tab("other", { windowId: "w2" });
  const { host, pending, counts } = fakeHost([...tabs, other]);
  let renders = 0;
  const viewport = new Viewport();
  const sidebar = new Sidebar(host, () => {
    renders++;
    const view = sidebar.view();
    viewport.update(view.rows.length, "w1", "", view.activeId, view.positions.get(view.activeId!)!);
  });
  const initial = sidebar.view();
  assert.equal(sidebar.view(), initial);
  const samples: number[] = [];
  let prev = tabs[0];
  for (let i = 1; i <= 1000; i++) {
    const next = tabs[i % tabs.length];
    const start = performance.now();
    sidebar.pressRow(next.id);
    sidebar.onUpdated({ ...prev, active: false });
    sidebar.onUpdated({ ...next, active: true });
    sidebar.onActiveChanged({ ...next, active: true });
    samples.push(performance.now() - start);
    pending[i - 1].resolve();
    assert.equal(sidebar.view().activeId, next.id);
    assert.equal(sidebar.view().rows, initial.rows);
    assert.equal(renders, i);
    prev = next;
  }
  await Promise.resolve();
  sidebar.onUpdated({ ...other, title: "changed" });
  assert.equal(renders, 1000);
  assert.deepEqual(counts, { tabs: 1, active: 1, layout: 1 });
  samples.sort((a, b) => a - b);
  t.diagnostic(`Node store + viewport, 1000 switches: median ${samples[500].toFixed(4)} ms, p95 ${samples[950].toFixed(4)} ms; 1 render request/switch, 0 extra host reads, 0 background renders`);
  assert.ok(samples[500] < 1);
});

test("500 rows: hysteresis, jumps, resize, active reveal and filter reset", (t) => {
  const v = new Viewport();
  v.update(500, "w1", "", "0", 0);
  const scroll = (row: number, height = 555) => v.onViewport({ scrollTop: row * STRIDE, viewportHeight: height });
  scroll(0);
  scroll(200);
  const mounted = v.end - v.start;
  assert.equal(mounted, 35);
  for (let i = 1; i <= 60; i++) assert.equal(scroll(200 + i / 10), false);
  assert.equal(scroll(207), true);
  t.diagnostic(`${mounted}/500 rows at 555px (${(500 / mounted).toFixed(1)}× fewer), 0 renders for 60 in-buffer events`);
  assert.equal(scroll(440, 1110), true);
  assert.ok(v.start <= 440 && v.end >= 470);
  v.update(500, "w1", "", "499", 499);
  assert.equal(v.end, 500);
  v.update(1, "w1", "match", "499", -1);
  assert.deepEqual([v.start, v.end, v.scrollTop], [0, 1, 0]);
  v.update(500, "w1", "", "499", 499);
  assert.equal(v.end, 500);
});

test("one giant nested group virtualizes and retains the active child when collapsed", () => {
  const tabs = Array.from({ length: 500 }, (_, i) => tab(String(i), { groupId: "inner", active: i === 499 }));
  const { host } = fakeHost(tabs, { w1: [group("outer"), group("inner", { parentId: "outer" })] });
  const sidebar = new Sidebar(host);
  const view = sidebar.view();
  assert.equal(view.rows.length, 502);
  assert.equal(view.rows[501].depth, 2);
  assert.equal(view.positions.get("499"), 501);
  sidebar.toggleGroup("outer", false);
  assert.equal(sidebar.view().rows.length, 2);
  assert.equal(sidebar.view().positions.get("499"), 1);
});
