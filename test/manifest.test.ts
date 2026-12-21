// Checks plugin.json and the view's style classes against the rules in Ardia's source
// (crates/ardia-app/src/plugins/v3/manifest.rs, crates/ardia-shell/src/style.rs). When an Ardia
// checkout sits next to this plugin (../ardia) the copied lists are also checked against it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "plugin.json"), "utf8"));
const view = readFileSync(join(root, "src/sidebar.tsx"), "utf8");
const ardia = [process.env.ARDIA_SRC, join(root, "../ardia")].find((path) => path && existsSync(join(path, "crates")));

const CAPABILITIES = [
  "process", "fs", "net", "tabs", "browser", "state", "engine", "ardiaData", "fullAccess", "cdp", "secrets",
  "clipboard", "worker", "shortcuts", "chrome", "uiOverrides", "windowRoot", "tabViewport", "webview",
  "privateWindows", "extensions", "scripts", "programs",
];
const MOTION_RANGES: Record<string, [number, number]> = {
  durationScale: [0, 3],
  responseScale: [0.5, 2],
  dampingScale: [0.75, 1.5],
};
const OVERRIDE_KEYS = ["mode", "tokens", "glass", "backdrop", "type", "metrics", "layout", "icons", "motion", "spacingScale"];
const WIDGETS = ["Icon", "NativeSlot", "PinnedTile", "ScrollView", "TabGroup", "TabRow", "TextInput"];
const ICONS = ["Plus", "Search", "XMark", "XMarkCircleFill"];

test("plugin.json is a valid manifest 3 sidebar.layout replacement", () => {
  assert.equal(manifest.manifest, 3);
  assert.match(manifest.id, /^[a-z0-9]+(-[a-z0-9]+)*$/);
  assert.equal(manifest.id, basename(root), "the id must equal the folder name");
  assert.ok(manifest.name.length >= 1 && manifest.name.length <= 80);
  assert.ok(Buffer.byteLength(manifest.description) <= 300);
  assert.ok(manifest.apiVersion === undefined || manifest.apiVersion === 1);
  assert.equal(manifest.main, undefined, "contributed themes auto-apply and sidebar.tsx owns per-view lifecycle");
  for (const [name, value] of Object.entries(manifest.capabilities)) {
    assert.ok(CAPABILITIES.includes(name), `unknown capability ${name}`);
    assert.equal(value, true);
  }
  const caps = manifest.capabilities;
  const slots = manifest.contributes.slots;
  assert.deepEqual(slots, [{ slot: "sidebar.layout", mode: "replace", view: "src/sidebar.tsx" }]);
  assert.ok(existsSync(join(root, slots[0].view)));
  assert.equal(caps.chrome, true, "slots need chrome");
  assert.equal(caps.uiOverrides, true, "replace slots and themes need uiOverrides");
  assert.equal(caps.tabs, true, "the view reads and drives tabs");
  assert.equal(caps.windowRoot, undefined, "a sidebar doesn't need the whole window");
});

test("the contributed motion theme is within Ardia's accepted ranges", () => {
  const [theme] = manifest.contributes.themes;
  assert.equal(theme.id, "snappy-motion");
  assert.match(theme.id, /^[A-Za-z0-9_-]+$/);
  assert.equal(theme.sites, undefined, "no sites: it is a base theme that applies everywhere");
  for (const key of Object.keys(theme)) assert.ok(["id", "name", "sites", ...OVERRIDE_KEYS].includes(key), key);
  assert.deepEqual(theme.motion, { durationScale: 0, responseScale: 0.5, dampingScale: 1.0 });
  for (const [key, value] of Object.entries(theme.motion as Record<string, number>)) {
    const [low, high] = MOTION_RANGES[key];
    assert.ok(value >= low && value <= high, `${key} ${value} outside ${low}–${high}`);
  }
});

const KEYWORDS = new Set(
  `flex block grid hidden visible invisible flex-row flex-col flex-row-reverse flex-col-reverse flex-wrap flex-nowrap
  flex-wrap-reverse flex-1 flex-auto flex-initial flex-none grow grow-0 shrink shrink-0 items-start items-end
  items-center items-baseline items-stretch self-start self-end self-center self-baseline self-stretch justify-start
  justify-end justify-center justify-between justify-around justify-evenly justify-stretch content-start content-end
  content-center content-between content-around content-evenly content-stretch relative absolute overflow-hidden
  overflow-visible overflow-clip overflow-scroll overflow-x-hidden overflow-y-hidden overflow-x-scroll
  overflow-y-scroll italic not-italic underline no-underline line-through truncate text-ellipsis whitespace-nowrap
  whitespace-normal text-left text-center text-right border border-solid border-dashed rounded shadow cursor-default
  cursor-pointer cursor-text cursor-move cursor-grab cursor-grabbing cursor-not-allowed cursor-no-drop
  cursor-crosshair cursor-ew-resize cursor-ns-resize cursor-col-resize cursor-row-resize cursor-copy cursor-alias
  text-xs text-sm text-base text-lg text-xl text-2xl text-3xl text-4xl font-thin font-extralight font-light
  font-normal font-medium font-semibold font-bold font-extrabold font-black leading-none leading-tight leading-snug
  leading-normal leading-relaxed leading-loose aspect-square aspect-video`.split(/\s+/),
);
const SPACING = `gap gap-x gap-y p px py pt pr pb pl m mx my mt mr mb ml w h size min-w min-h max-w max-h basis inset
  inset-x inset-y top right bottom left`.split(/\s+/);
const PALETTE = `background surface surface-hover elevated foreground muted accent accent-foreground border subtle danger
  warning success white black transparent`.split(/\s+/);
const RADIUS = ["none", "xs", "sm", "md", "lg", "xl", "2xl", "3xl", "full"];

const number = (v: string) => /^-?\d+(\.\d+)?$/.test(v);
const scaleLen = (v: string) => ["auto", "full", "px"].includes(v) || number(v) || /^\d+(\.\d+)?\/\d+(\.\d+)?$/.test(v) || /^\[.+\]$/.test(v);
const color = (v: string) => {
  const [name, alpha] = v.split("/");
  return PALETTE.includes(name) && (alpha === undefined || number(alpha));
};

function validToken(token: string): boolean {
  const body = token.replace(/^(hover|active):/, "");
  if (KEYWORDS.has(body)) return true;
  for (const prefix of [...SPACING].sort((a, b) => b.length - a.length)) {
    if (body.startsWith(`${prefix}-`) && scaleLen(body.slice(prefix.length + 1))) return true;
  }
  const rounded = body.match(/^rounded-(.+)$/);
  if (rounded) return RADIUS.includes(rounded[1]) || /^(t|r|b|l|tl|tr|br|bl)(-.+)?$/.test(rounded[1]);
  for (const prefix of ["bg", "text", "border"]) {
    if (body.startsWith(`${prefix}-`) && color(body.slice(prefix.length + 1))) return true;
  }
  if (/^border-(\d+|[xytrbl](-\d+)?)$/.test(body)) return true;
  if (/^opacity-\d+$/.test(body)) return true;
  if (/^shadow-(none|2xs|xs|sm|md|lg|xl|2xl)$/.test(body)) return true;
  return false;
}

function classStrings(source: string): string[] {
  const block = source.match(/export const CLASSES = \{([\s\S]*?)\n\};/);
  assert.ok(block, "sidebar.tsx keeps its classes in CLASSES");
  return [...block[1].matchAll(/"([^"]*)"/g)].map((match) => match[1]);
}

test("every class in the view is a style token ardia-shell compiles", () => {
  const tokens = classStrings(view).flatMap((classes) => classes.split(/\s+/).filter(Boolean));
  assert.ok(tokens.length > 50);
  const unknown = tokens.filter((token) => !validToken(token));
  assert.deepEqual(unknown, []);
  assert.ok(!/\bclass="/.test(view), "inline class strings would skip this check");
});

test("the view preserves native header, field and footer, strips double TextInput border, and overlays close cleanly", () => {
  assert.ok(view.includes('<NativeSlot name="sidebar.header"'), "preserves macOS traffic lights and window controls");
  assert.ok(/nativeHeader:\s*"[^"]*min-h-\[46px\]/.test(view), "locks 46px header floor so ShellView-only redraws never flicker vertically");
  assert.ok(view.includes('<NativeSlot name="sidebar.field"'), "preserves Arc address bar");
  assert.ok(view.includes('<NativeSlot name="sidebar.footer"'), "preserves profile switcher footer");
  assert.ok(view.includes("border-0"), "strips TextInputWidget default border inside CLASSES.field");
  assert.ok(view.includes("absolute right-1 inset-y-0"), "overlays close button without shrinking TabRow pill");
  assert.ok(!/active:opacity-80/.test(view), "no redundant opacity dim over native TabControl press wash");
  assert.ok(view.includes("cx.useRef") && view.includes("cx.notify()"), "per-view lifecycle without globalThis singleton");
});

test("the view uses native hover/press styles and no JS hover round-trips or delays", () => {
  assert.ok(!/onHover\b/.test(view), "no onHover handlers");
  assert.ok(!/onClick\b/.test(view), "activation happens on mouse-down, not click");
  assert.ok(!/setTimeout|setInterval|requestAnimationFrame/.test(view), "no artificial delays");
  assert.ok(/hover:/.test(view) && /active:/.test(view));
  assert.ok(/onMouseDown=\{\(\) => sidebar\.pressRow/.test(view));
  assert.ok(/onMouseDown=\{\(\) => sidebar\.pressClose/.test(view));
});

test("the view only uses widgets and icons Ardia registers", () => {
  const imported = view.match(/import \{([^}]*)\} from "ardia\/widgets"/)?.[1].split(",").map((name) => name.trim());
  assert.deepEqual(imported?.sort(), WIDGETS);
  const icons = [...view.matchAll(/<Icon name="([^"]+)"/g)].map((match) => match[1]);
  assert.ok(icons.every((name) => ICONS.includes(name)), icons.join(","));
});

test("copied rules still match the Ardia source", { skip: !ardia && "no Ardia checkout next to the plugin" }, () => {
  const read = (path: string) => readFileSync(join(ardia as string, path), "utf8");
  const style = read("crates/ardia-shell/src/style.rs");
  for (const keyword of KEYWORDS) assert.ok(style.includes(`"${keyword}"`), keyword);
  for (const token of PALETTE.slice(0, -3)) assert.ok(style.includes(`"${token}"`), token);
  const caps = read("crates/ardia-app/src/plugins/v3/capabilities.rs");
  for (const name of Object.keys(manifest.capabilities)) assert.ok(caps.includes(`"${name}"`), name);
  const motion = read("crates/ardia-theme/src/plugin_style.rs");
  for (const [key, [low, high]] of Object.entries(MOTION_RANGES)) {
    const found = motion.match(new RegExp(`\\("${key}", ([\\d.]+), ([\\d.]+)\\)`));
    assert.ok(found, key);
    assert.deepEqual([Number(found[1]), Number(found[2])], [low, high], key);
  }
  const widgets = read("crates/ardia-ui/src/shell_widgets.rs");
  for (const name of WIDGETS) assert.ok(widgets.includes(`register("${name}"`), name);
  const icons = read("crates/ardia-ui/src/primitives/icons.rs");
  for (const name of ICONS) assert.match(icons, new RegExp(`\\b${name} =>`), name);
  const slots = read("crates/ardia-ui/src/chrome_slots.rs");
  assert.ok(slots.includes('"sidebar.layout"'));
  const tabs = read("crates/ardia-app/src/plugins/v3/host/browser.rs");
  for (const fn of ['"active"', '"list"', '"activate"', '"close"', '"open"', '"layout"']) assert.ok(tabs.includes(fn), fn);
  for (const event of ['"activeChanged"', '"opened"', '"updated"', '"closed"']) assert.ok(tabs.includes(`.event(${event}`), event);
});

test("slot, close clearance and dynamic spacer dimensions match the Rust runtime", async () => {
  const { STRIDE, spacer, groupIndent } = await import("../src/viewport.ts");
  assert.ok(view.includes('nativeFixed: "relative flex flex-col w-full h-auto shrink-0"'));
  assert.ok(view.includes('rowFaceClosable: "h-[34px] pr-7"'));
  assert.ok(view.includes("CLASSES.rowFaceClosable : CLASSES.rowFace"));
  assert.ok(view.includes(`h-[${STRIDE}px] pb-[3px]`));
  assert.equal(spacer(500), "shrink-0 h-[18500px]");
  for (const classes of [spacer(1), spacer(500), groupIndent(0), groupIndent(8)]) {
    assert.ok(classes.split(" ").every(validToken));
  }
  if (!ardia) return;
  const read = (file: string) => readFileSync(join(ardia, "crates", file), "utf8");
  const layout = read("ardia-theme/src/layout.rs");
  for (const [name, value] of [["ROW_HEIGHT", 34], ["ROW_GAP", 3], ["GROUP_INDENT", 16]]) {
    assert.ok(layout.includes(`pub const ${name}: f32 = ${value}.0;`));
  }
  const style = read("ardia-shell/src/style.rs");
  for (const rule of ['"auto" => return Some(Len::Auto)', 'inner.strip_suffix("px")',
    '"pr-" => style.padding.right', 'steps * 4.0', 'MAX_LENGTH_PX: f32 = 100_000.0']) assert.ok(style.includes(rule));
  assert.ok(read("ardia-ui/src/shell_widgets/tab_faces.rs").includes("styled(row, cx.style)"));
  assert.ok(read("ardia-shell/src/scroll_view.rs").includes('post("viewport", &viewport.payload(), Coalesce::Latest)'));
});
