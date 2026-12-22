import type { ViewContext } from "ardia/ui";
import { Icon, TabGroup, TabRow, TextInput } from "ardia/widgets";
import { events, host } from "./host.ts";
import { closable, countLabel, face, groupColor } from "./model.ts";
import type { VisualRow, Tab } from "./model.ts";
import { groupIndent } from "./viewport.ts";
import { Sidebar } from "./store.ts";

// Replaces `sidebar.tabs` directly inside Ardia's native scroll container so
// `sidebar.header`, `sidebar.field` (Arc address bar), `sidebar.pinned`, and
// `sidebar.footer` stay native siblings outside ShellView's Portal and never
// disappear or shift during hover, pointer movement, or redraws.
export const CLASSES = {
  root: "flex flex-col w-full gap-2 pt-1 text-foreground",
  top: "flex flex-row items-center gap-1 shrink-0",
  iconButton:
    "flex items-center justify-center size-7 shrink-0 rounded-md cursor-pointer text-muted hover:bg-surface-hover hover:text-foreground active:bg-subtle",
  field: "flex flex-row items-center flex-1 min-w-0 gap-1 h-7 px-2 rounded-md bg-subtle border border-border/40",
  input: "flex-1 min-w-0 h-full px-0 border-0 rounded-none",
  clear: "flex items-center justify-center size-5 shrink-0 rounded-full cursor-pointer text-muted hover:text-foreground active:bg-subtle",
  list: "flex flex-col w-full shrink-0",
  slot: "relative flex flex-col shrink-0 h-[37px] pb-[3px]",
  header: "h-[34px] py-0 shrink-0",
  rowFace: "h-[34px]",
  rowFaceClosable: "h-[34px] pr-7",
  row: "relative flex flex-row items-center min-w-0",
  hit: "w-full min-w-0 cursor-pointer",
  closeWrap: "absolute right-1 inset-y-0 flex items-center",
  close:
    "flex items-center justify-center size-6 shrink-0 rounded-md cursor-pointer opacity-0 hover:opacity-100 text-muted hover:bg-surface-hover hover:text-foreground active:bg-subtle",
  divider: "absolute inset-x-1 bottom-[1px] border-b border-dashed border-border/60",
  empty: "flex flex-col items-center gap-2 py-6 text-sm text-muted",
  emptyButton: "px-3 py-1 rounded-md text-xs cursor-pointer bg-surface hover:bg-surface-hover active:bg-subtle",
  status: "flex flex-row items-center justify-between gap-2 shrink-0 h-5 px-1 text-xs text-muted",
  statusText: "min-w-0 truncate",
};

type Props = { windowId?: string };

export default function SnappySidebar(props: Props, cx: ViewContext<Props>) {
  // Per-view store: `ardia-shell` automatically scopes and tears down `events.*.on()` via `view.subs`
  // on unmount, hot reload, or VM recycle — no stale `globalThis` singletons or leaked listeners.
  const storeRef = cx.useRef<Sidebar | null>(null);
  if (!storeRef.current) {
    const created = new Sidebar(host, () => cx.notify());
    created.wire(events);
    storeRef.current = created;
  } else {
    storeRef.current.setNotify(() => cx.notify());
  }
  const sidebar = storeRef.current;
  const windowId = typeof props.windowId === "string" ? props.windowId : null;
  const view = sidebar.view(windowId);

  const row = (tab: Tab, depth: number) => (
    <div key={`row:${tab.id}`} class={CLASSES.row}>
      <div class={CLASSES.hit} onMouseDown={() => sidebar.pressRow(tab.id, windowId)}>
        <TabRow class={closable(tab) ? CLASSES.rowFaceClosable : CLASSES.rowFace} {...face(tab, view.activeId)} depth={depth} loading={tab.loading === true} />
      </div>
      {closable(tab) ? (
        <div key={`close-wrap:${tab.id}`} class={CLASSES.closeWrap}>
          <div key={`close:${tab.id}`} class={CLASSES.close} onMouseDown={() => sidebar.pressClose(tab.id, windowId)}>
            <Icon name="XMark" size={10} color="muted" />
          </div>
        </div>
      ) : null}
    </div>
  );

  const item = (entry: VisualRow, index: number) => (
    <div key={entry.kind === "tab" ? `slot:${entry.tab.id}` : `group:${entry.group.id}`} class={CLASSES.slot}>
      {entry.kind === "tab" ? row(entry.tab, entry.depth) : (
        <div class={groupIndent(entry.depth)}>
          <TabGroup
            class={CLASSES.header}
            title={entry.group.title}
            color={groupColor(entry.group.color)}
            icon={entry.group.icon}
            open={entry.open}
            hoverable={true}
            onToggle={view.filtering ? undefined : (open: boolean) => sidebar.toggleGroup(entry.group.id, open)}
          />
        </div>
      )}
      {index + 1 === view.pinnedRows.length && view.items.length ?
        <div key="pin-divider" class={CLASSES.divider} /> : null}
    </div>
  );

  const empty = view.total === 0;
  const noMatch = !empty && view.shown === 0;

  return (
    <div class={CLASSES.root}>
      <div class={CLASSES.top}>
        <div key="new-tab" class={CLASSES.iconButton} onMouseDown={() => sidebar.newTab(windowId)}>
          <Icon name="Plus" size={14} color="muted" />
        </div>
        <div class={CLASSES.field} onKeyDown={sidebar.ui.filter ? ({ key }: { key: string }) => {
          if (key === "escape" || key === "Escape") sidebar.setFilter("");
        } : undefined}>
          <Icon name="Search" size={12} color="muted" />
          <TextInput
            key="filter"
            class={CLASSES.input}
            value={sidebar.ui.filter}
            placeholder="Filter tabs"
            onChange={(value: string) => sidebar.setFilter(value)}
            onSubmit={() => sidebar.submit(windowId)}
          />
          {sidebar.ui.filter ? (
            <div key="clear" class={CLASSES.clear} onMouseDown={() => sidebar.setFilter("")}>
              <Icon name="XMarkCircleFill" size={12} color="muted" />
            </div>
          ) : null}
        </div>
      </div>

      <div class={CLASSES.list}>
        {view.rows.map(item)}
        {empty ? (
          <div key="empty" class={CLASSES.empty}>
            <div>No tabs in this window</div>
            <div key="empty-new" class={CLASSES.emptyButton} onMouseDown={() => sidebar.newTab(windowId)}>
              New Tab
            </div>
          </div>
        ) : null}
        {noMatch ? (
          <div key="no-match" class={CLASSES.empty}>
            {`No tabs match “${sidebar.ui.filter.trim()}”`}
          </div>
        ) : null}
      </div>

      <div class={CLASSES.status}>
        <div class={CLASSES.statusText}>{countLabel(view.shown, view.total, view.filtering)}</div>
        <div class={CLASSES.statusText}>
          {view.windowCount > 1 ? `${view.profileName} · Window ${view.windowIndex}/${view.windowCount}` : view.profileName}
        </div>
      </div>
    </div>
  );
}
