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
  <img src="https://img.shields.io/badge/network-only%20when%20saving%20a%20page-success.svg" alt="Network only when saving a page" />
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
- **Windows, as in Workona.** Open a workspace in this window: the window's workspace is
  saved and its tabs close, so memory is freed instead of piling up windows. Or open it in a
  new window from the row's button, the menu, or with ⌘/Ctrl-click (middle-click too). Save
  any open window from any manager page, close windows from the sidebar (unsaved ones ask
  first), and move a tab to another window, another workspace (open or closed) or a new window
  without reloading it.
- **Resources, notes and tasks, as in Workona.** Each workspace has Tabs, Resources, Notes,
  Tasks and History views (⌘/Ctrl-click a view, or the split button, to show two side by side).
  Resources are links kept in sections without staying open as tabs: add them from open tabs or
  by address, open one (or switch to it if it is open), open or close a whole section, drag to
  reorder, move to another workspace. Notes save while you type. Tasks can be starred for
  Today or Soon, carry a page, and gather in **My Tasks** with tasks of your own.
- **Organised like Workona.** Sidebar sections that collapse and take dropped workspaces, an
  Archive, a description and property fields under the title, and space templates that new
  workspaces can start from. Search covers tabs in every window, resources, notes and tasks;
  start with `tabs`, `resources`, `notes` or `tasks` to narrow it.
- **Tabs in bulk.** Select tabs with checkboxes (Shift for a range) to close, move, copy or save
  them as resources; close duplicates, sort by title or domain, suspend tabs (now, or
  automatically after a chosen idle time or above a number of loaded tabs, never for sites you
  list), mute a playing tab, drag tabs onto a workspace in the sidebar. With tabs selected, D saves
  them as resources, → moves, Delete closes, C copies. Shortcuts: ⌥T show the manager tab (again:
  back to your page), ⌥F search, ⌥E back to the previous window, ⌥W the quick panel; closing the
  workspace and a quick task can be bound in the browser's shortcut settings.
- **Merge and split windows.** Merge other windows into this one, or split a window in two, from
  a tab or from a selection; the new window opens beside the old one. Tabs move without
  reloading, and a workspace whose window is merged away is saved first.
- **A quick panel over any page (⌥W).** Save the page as a resource of any workspace and
  section, or move the tab there; add a task for the page with a due date (the toolbar button
  counts the page's open tasks); suspend the other tabs or keep the site awake.
- **Less upkeep.** Resources take the new title of their page, a section can replace the
  window's tabs (**Open only these**), links go out by email, tasks have due dates and details,
  notes are Markdown with check boxes, and the empty search box lists your recent tabs while a
  typed search also covers the browser history.
- **A tab that says which workspace.** The pinned manager tab of a workspace window shows the
  first letter of the workspace's name on its colour, and the name as its title, as Workona's
  tab does. ⌥T (or the toolbar button) brings it up.
- **Back after a restart.** Workspace windows come back with their manager tabs when the
  browser restores the session. When it does not (start page set to the New Tab page, or a
  crash that leaves one empty window), Tabfolio reopens the workspaces that were open, each in
  its own window, and the windows that were not saved, all with their pages pending, then closes
  the empty window; windows closed on purpose stay closed. It can be turned off in Settings.
- **Back after losing the browser profile.** When Tabfolio starts with an empty library and the
  helper still holds an automatic backup, it offers to restore it: the workspaces come back and
  the windows that were open reopen.
- **A sidebar you can read.** Open windows and saved workspaces, live counts, colours. Hover
  a workspace (or focus it and press →) to preview its tabs with their state and actions.
- **Tabs with context.** Favicons from the browser's own cache, Open / Pending / Saved
  badges, copy link, close or remove, search across every workspace with `/`.
- **Workspace menu.** Open in a new window or in this window, close the window to free memory
  (saved first), duplicate, rename, colour, reorder, delete; in the detail header and on every
  sidebar row.
- **Automatic backups outside the browser, in the background.** Within a minute of a change,
  every workspace and every unsaved window is written by the Tabfolio helper (see Install) as JSON
  (import it in Tabfolio), with bookmark HTML (any browser imports it), hourly copies for a day
  and daily copies for a month. No download, dialog or notification is involved. Removing
  Tabfolio or losing the browser profile does not lose your tabs.
- **Your data, your files.** JSON backups with full history, bookmark HTML export, import of
  Tabfolio JSON, bookmark HTML and Workona exports (workspaces, sections, resources, notes,
  tasks, My Tasks and archived workspaces).
- **Save pages as files, as they look.** From a tab's menu, a group's menu, a selection of tabs,
  the page's own right-click menu (the whole page or just the selected part) or a shortcut:
  - **HTML, one file** holds the page as it is on screen, not as it was first served: what
    scripts built, rules they added to style sheets, adopted style sheets, open and closed shadow
    roots, typed form values (never passwords), canvas pixels, frames of any site, SVG sprites,
    pictures chosen for dense screens at their shown size, and every image, font and style sheet
    inside the file. Rules that match nothing on the page are left out with their images, an
    image used by several rules is stored once, and fonts the page never used or could not load
    are left out: on real pages the copy is 1.5 to 4.5 times smaller and saved 3 to 4 times
    faster than without this, and looks the same. Scripts are left out, so it stays as captured.
  - **PDF, as on screen** is not the print dialog: screen styles, backgrounds and the window's
    width, on one page as tall as the page (or on A4 / Letter pages), with selectable text, links
    and an outline from the headings. 100vh sections keep their height, pages that scroll inside
    a box (chat, mail, documents) are printed whole, and frames of other sites keep their
    backgrounds.
  - **A picture of the whole page (PNG)** at the screen's sharpness.
  - **The readable text as Markdown**: the main content only (menus, sidebars and footers left
    out), with headings, lists, tables, code with its language, links and images at their full
    address, and formulas as TeX where the page has it (MathML, KaTeX, Wikipedia). For notes,
    and for agents.

  Pages are scrolled through first so that lazy content is there. Files go to
  `Downloads/Tabfolio/<workspace>/<group>/`; Settings → Saving pages lists them (open, show in
  folder) and sets the default formats, the PDF pages and the folders.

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

**Backup helper (once):** automatic backups are written by a small native messaging host
(`native/tabfolio_backup.py`, Python standard library only), so they never go through the
browser's downloads. Copy the command shown in Tabfolio's Settings, or run:

```sh
npm run helper -- install --id <extension id>   # the id is in Settings and on the extensions page
```

It installs into `~/Library/Application Support/Tabfolio/helper` and registers with each
Chromium browser found (Brave, Chrome, Chromium, Edge; `--browser brave` to choose). Backups go
to `~/Library/Application Support/Tabfolio/Backups` unless you pass `--dir <folder>`.
`npm run helper -- uninstall` removes it and keeps the backups.

**Agent commands (optional):** the helper also installs `tabfolio-agent`, so that a script or a
coding agent on the same computer can ask for two things, and only these: list the open windows
(workspace names and tab groups, no page addresses), and gather pages into a named tab group in
a workspace's window.

```sh
H=~/Library/Application\ Support/Tabfolio/helper
"$H/tabfolio-agent" windows
"$H/tabfolio-agent" group --workspace Research --title "1 Papers" --color blue \
  "Survey=https://example.org/survey" https://example.org/notes
```

Pages can be saved as files too: `"$H/tabfolio-agent" do save group="1 Papers" format=pdf` (or
`tabs=[ID,…]`, `workspace=NAME`; `format` is `html`, `pdf`, `png`, `md`, a list such as
`html,md`, `both` for HTML and PDF, or `all`; `paper=a4` for A4 pages). Tabs stay where they are
unless `activate=true`; a page in the background may miss content that loads on scrolling.
`"$H/tabfolio-agent" do read tab=ID` answers with the page's readable text as Markdown without
writing a file, so an agent can read a page you have open, signed in. Saving as HTML or reading
first needs the site access granted once from Tabfolio's own menu.

A group with that title (or one named with `--reuse OLD`, which is renamed) gets only the pages
it lacks; a page already open in the window joins it; the rest open as pending tabs. Running it
again adds nothing. Commands wait as files in `~/Library/Application Support/Tabfolio/Agent`,
which Tabfolio reads every 30 seconds while that folder exists. It does not exist until the
first command, and `tabfolio-agent off` removes it.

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

Everything stays in the browser profile. Tabfolio makes network requests only when you save a
page as HTML: it fetches that page's images, fonts and style sheets again (from the browser's
cache when it can) to put them inside the file, and sends nothing anywhere. Extension pages may
connect only to `http:` and `https:` addresses for this (`connect-src http: https:`), no remote
code is loaded, and favicons come from the browser's own
favicon cache. Removing the extension or the profile deletes its storage, which is why
Tabfolio keeps automatic backups in the helper's folder (on by default, in Settings):
`Tabfolio-latest.json` restores everything through **Import backup**, including windows that
were never saved, and `README.txt` in that folder explains the hourly and daily copies. The
`nativeMessaging` permission is used only to hand these files to the helper, which writes
nowhere else, and to collect agent commands when their folder exists (see Install), and `history` only to search the browser history from the manager page. Saving pages uses `scripting` with access to all sites (asked for the first time you save a page as HTML or Markdown) to read the page, `activeTab` so that the page's right-click menu and shortcut work on that page before then, `contextMenus` for that menu, `debugger` only while a PDF or PNG is made (the browser shows a bar for those seconds), `offscreen` and `downloads` to write the file, and `downloads.open` to open a saved file from Settings. For a
copy that survives losing the disk, choose a synced or backed-up folder with `--dir`. See
[SECURITY.md](SECURITY.md) for reporting.

## Development

```sh
npm run watch          # rebuild on change
npm run lint           # ESLint + Prettier
npm run typecheck      # tsc
npm test               # unit tests (TypeScript runs directly on Node 24+)
npm run test:browser   # builds, then six acceptance suites in Chrome for Testing
npm run bench          # request, timing and memory measurement
npm run screenshots    # regenerates docs/screenshots
```

The acceptance suites are the contract: they assert tab counts, the requests seen by a local
fixture server and storage contents, for the 23-tab regression, the 50-tab lazy restore,
the manager UI, the window commands and the workspace content (resources, notes, tasks,
sections, templates, archive, bulk actions) and browser restarts with and without session
restore. CI runs lint, type check, unit and acceptance suites on every push; a `v*`
tag builds a GitHub Release with the packaged extension.

## License

[MIT](LICENSE) © Tran Ly Nhat Hao
