<p align="center">
  <img src="src/icons/128.png" width="72" height="72" alt="" />
</p>
<h1 align="center">Tabfolio</h1>
<p align="center">
  Save browser windows as workspaces and reopen them without loading every tab.<br />
  Local, no account, no server. Chrome, Brave and Safari.
</p>
<p align="center">
  <a href="https://github.com/tranlynhathao/Tabfolio/actions/workflows/test.yml"><img src="https://github.com/tranlynhathao/Tabfolio/actions/workflows/test.yml/badge.svg" alt="Tests" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT" /></a>
  <img src="https://img.shields.io/badge/manifest-v3-555.svg" alt="Manifest V3" />
  <img src="https://img.shields.io/badge/network-none-success.svg" alt="No network" />
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/manager-dark.png" />
    <img src="docs/screenshots/manager-light.png" width="880" alt="The Tabfolio manager: open windows and saved workspaces in the sidebar, the tabs of a workspace in the detail pane" />
  </picture>
</p>

## Why

Each project you work on becomes a window with dozens of tabs: papers, repositories,
documents, dashboards. Keeping those windows open costs memory. Closing them costs
context. Tabfolio keeps the context and gives the memory back: close a project's window,
come back days later, and open only the page you need. The other tabs wait as placeholders
that load the moment you select them.

Opening a 50-tab workspace makes **one** page request and uses about 1.3 GB in total,
against 50 requests and 6.1 GB when every page loads (`npm run bench`).

## What it does

- **Workspaces from windows.** Save a window; its web tabs are recorded automatically while
  the pinned manager tab stays open. Order, pins and the selected tab are kept, with a
  history of recent layouts.
- **Open without the cost.** Reopening a workspace loads only the selected page. The other
  tabs are pending placeholders that make no request until selected. **Load all now** loads
  them at once.
- **Never twice.** A workspace whose window is open is brought forward and only missing tabs
  are added. A page that is already open, in any window, is switched to instead of reloaded.
- **Windows are recognised.** After an import, open windows that already hold a workspace's
  pages are linked to it by their URLs; strong matches link themselves.
- **A sidebar you can read.** Open windows and saved workspaces, live counts, colours. Hover
  a workspace (or focus it and press →) to preview its tabs with their state and actions.
- **Tabs with context.** Favicons from the browser's own cache, Open / Pending / Saved
  badges, copy link, close or remove, search across every workspace with `/`.
- **Workspace menu.** Rename, colour, reorder, close the window to free memory (saved first),
  delete.
- **Your data, your files.** JSON backups with full history, bookmark HTML export, import of
  Tabfolio JSON, bookmark HTML and Workona exports.
- Light and dark themes. English and Vietnamese.

<p align="center">
  <img src="docs/screenshots/preview-dark.png" width="880" alt="Hovering a workspace in the sidebar shows its tabs, their state and quick actions" />
</p>

## Install

```sh
git clone https://github.com/tranlynhathao/Tabfolio.git
cd Tabfolio
npm ci
npm run build          # writes dist/chromium
```

**Chrome / Brave:** open `chrome://extensions`, turn on Developer mode, choose **Load
unpacked** and select `dist/chromium/`. Keep the folder where it is; the browser reads it on
every start. `npm run package` writes `dist/Tabfolio-Chromium.zip` if you prefer a copy.

**Safari (macOS):** run `./scripts/build-mac.sh` (Xcode 27) or open
`safari/Tabfolio/Tabfolio.xcodeproj`, then enable Tabfolio in Safari Settings → Extensions.

Click the toolbar button in any window to open the manager for that window.

## How it works

Three parts run in the browser, nothing elsewhere.

| Part             | Role                                                                                                                                   |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Service worker   | Records every tracked window into its workspace, opens saved layouts, answers the manager. All tab work runs through one serial queue. |
| Manager page     | The sidebar and detail pane. Reads storage and the live tabs, never writes storage itself.                                             |
| Placeholder page | A tiny extension page standing in for a tab that has not been loaded. It replaces itself with the real page when selected.             |

A window belongs to a workspace through its pinned manager tab, whose URL carries the
workspace id. Removals are committed only after the window settles, so a window closed
with 50 tabs keeps 50 tabs. Saved layouts always hold real URLs, never placeholders.

Details: [CONTRIBUTING.md](CONTRIBUTING.md) for the code layout, [CHANGELOG.md](CHANGELOG.md)
for what changed in each version.

## Privacy

Everything stays in the browser profile. Extension pages cannot make network requests
(`connect-src 'none'`), no remote code is loaded, and favicons come from the browser's own
favicon cache. Removing the extension or the profile deletes its data, so export a JSON
backup now and then. See [SECURITY.md](SECURITY.md) for reporting.

## Development

```sh
npm run watch          # rebuild on change
npm run lint           # ESLint + Prettier
npm run typecheck      # tsc
npm test               # unit tests (TypeScript runs directly on Node 24+)
npm run test:browser   # builds, then three acceptance suites in Chrome for Testing
npm run bench          # request, timing and memory measurement
npm run screenshots    # regenerates docs/screenshots
```

The acceptance suites are the contract: they assert tab counts, the requests seen by a local
fixture server and storage contents, for the 23-tab regression, the 50-tab lazy restore and
the manager UI. CI runs lint, type check, unit and acceptance suites on every push; a `v*`
tag builds a GitHub Release with the packaged extension.

## License

[MIT](LICENSE) © Tran Ly Nhat Hao
