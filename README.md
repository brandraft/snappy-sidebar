# Snappy Sidebar

A Manifest 3 plugin for [Ardia](https://github.com/ardia-browser/ardia) that makes the vertical sidebar feel instant while keeping Ardia's native header, Arc address bar, pinned tiles, groups, and footer.

## What it does

- Instant mouse-down tab switching with zero active-pill glide delay
- Faster sidebar open/close motion via a built-in motion theme (`durationScale: 0`, `responseScale: 0.5`)
- Replaces only `sidebar.tabs` so Ardia's native header, Arc address bar, pinned tiles, scroll container, and footer stay completely untouched
- Built-in filter bar above the tab list
- Zero external dependencies and minimal permissions (`tabs`, `chrome`, `uiOverrides`)

## Setup

Clone directly into Ardia's plugins folder:

```sh
git clone https://github.com/brandraft/snappy-sidebar.git ~/.config/ardia/plugins/snappy-sidebar
```

Or if you have the `ardia` CLI installed:

```sh
git clone https://github.com/brandraft/snappy-sidebar.git
ardia plugins install ./snappy-sidebar
```

Then in Ardia:

1. Open **Settings > Plugins**.
2. Enable **Snappy Sidebar**.
3. Approve **UI Overrides** when prompted.

To revert at any time, toggle **Snappy Sidebar** off in **Settings > Plugins** (or press `Cmd+Option+Shift+R` on macOS / `Ctrl+Alt+Shift+R` on Linux and Windows for Safe Mode).

## Tests

```sh
node --test test/*.test.ts
```

## License

MIT
