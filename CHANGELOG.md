# Changelog

All notable changes to Tabfolio are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [0.3.0] - 2026-12-01

### Added

- Manager page rebuilt with Preact: dark sidebar with **Open** and **Saved** lists, detail pane with favicons and Open / Pending / Saved badges, light and dark themes.
- Hover (or focus and press →) a workspace in the sidebar to preview its tabs with their state and quick actions.
- Opening a page that is already open in any window switches to it instead of loading it again (setting).
- Tab actions: copy link, close an open tab, remove a saved tab (previous layout kept in History).
- Workspace menu: rename, colour, move up and down, drag to reorder, close the window to free memory, delete.
- Link open windows to the saved workspaces they match by URL; strong matches link themselves (setting), weaker ones are offered with **Link** / **Link all**.
- Import of a Workona JSON export, keeping colours and appending resources.
- Settings dialog.

### Changed

- Sources moved to `src/` in TypeScript; esbuild builds `dist/chromium`. Load the extension from that folder.
- Favicons come from the browser's favicon cache through the `favicon` permission.
- Unit tests run the TypeScript sources directly on Node 24+.

### Removed

- The plain `extension/` folder; `model.js` is bundled into the worker and the pages.

## [0.2.0] - 2026-11-30

### Added

- Search across saved workspaces by title or domain (`/`).
- Lazy restore: reopening a workspace loads only the selected page; the other tabs are pending placeholders that load when selected. **Load all now** loads them at once.
- Live states (Open, Pending, Saved) in the manager.
- Autosave pauses when the manager tab is dragged into another window.
- Benchmark script and Chrome for Testing acceptance suites.

## [0.1.0] - 2026-11-30

### Added

- Save a window as a workspace; its web tabs are recorded automatically while the pinned manager tab is open.
- History of recent layouts and a recovery copy for bursts of tab closures.
- JSON backup and bookmark HTML export and import.
- Safari (macOS) app wrapper.
