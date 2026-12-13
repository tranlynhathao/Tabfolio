# Changelog

All notable changes to Tabfolio are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Fixed

- `tabfolio-agent do move` keeps the moved tabs in their tab group; moving a whole group used to leave all but one of its tabs ungrouped.
- Saved tabs moved to a new window all leave the layout they came from; the first of them used to stay there too. A tab group whose last tab moves away is no longer kept in the saved layout.
- A tab group's menu opened during the head's fade-in no longer slides under the tab rows below it, where a click went to the row and opened the workspace.

### Changed

- Tabfolio may now make network requests, only while saving a page as HTML, to put that page's resources in the file (`connect-src http: https:`, was `'none'`). New permissions: `scripting`, `activeTab`, `contextMenus`, `downloads`, `downloads.open`, `offscreen`, `debugger`, and access to all sites as an optional permission asked for on first use.
- Settings open as a wide dialog with a section list, one row per option and switches on the right; the helper box shows the browser's own error.
- On macOS the helper is also registered in Google Chrome's host folder when installed for Brave, which looks there (Brave 1.100 never found a host registered only under BraveSoftware, so no backup was written).
- Default shortcuts are now ⌥F search, ⌥E back to the previous window and ⌥W the quick panel (⌥T unchanged). ⌥S, ⌥A and ⌥D were taken by other extensions and window managers; an installed copy keeps its old bindings until they are changed in the browser's shortcut settings.

### Added

- **Move a whole tab group**: "Move group to…" beside each group's head, in a window's page, a workspace (open or closed) and All windows, or drag the head onto a window or a workspace in the sidebar or onto the new-window zone. The group arrives as one, with its name, colour, folded state and tab order; live tabs keep their page, saved ones arrive pending.
- **Save pages as files**: from a tab's, a selection's or a group's menu, the page's right-click menu (whole page or the selected part), a shortcut (Save this page, unbound) and `tabfolio-agent do save`: **one HTML file** with everything inside, as it is on screen (DOM built by scripts, CSS-in-JS rules, adopted sheets, shadow roots, form values without passwords, canvas, frames of any site, SVG sprites, images at their shown density, fonts and style sheets), a **PDF as on screen** (screen styles, backgrounds, the window's width, one page as tall as the page or A4 / Letter pages, 100vh sections held, pages that scroll inside a box printed whole, selectable text, links, outline), a **PNG of the whole page**, or the **readable text as Markdown** (main content, tables, code, TeX formulas). Rules that match nothing are left out with their images, images used by several rules are stored once and unused fonts are dropped: real pages save 3–4× faster into files 1.5–4.5× smaller. Files go to `Downloads/Tabfolio/<workspace>/<group>/`; Settings → Saving pages lists them and sets default formats, PDF pages and folders.
- **`tabfolio-agent do read tab=ID`**: the page's readable text as Markdown in the reply.
- **Agent control**: Tabfolio keeps a connection to the helper open, so `tabfolio-agent` commands are answered within a second instead of at the next half-hourly check; new actions list tabs and workspaces, focus, open (pending), move, close, pin, mute, reload and discard tabs, group, ungroup and edit tab groups, sort a workspace, open, close, save and suspend workspaces, and merge or split windows (`tabfolio-agent do OP KEY=VALUE…`). Tabfolio's own tabs are never touched. Setting: Let local agents control windows and tabs (on).
- **Agent commands**: `tabfolio-agent`, installed with the helper, lets a local script list the windows or gather pages into a named tab group in a workspace's window (pending tabs, nothing opened twice). Off until its inbox folder exists.
- **Open in this window**: switch the current window to another workspace, as Workona does. The window's workspace is saved first and its tabs close; a window with unsaved pages is never switched.
- Sidebar rows show window actions on hover or focus: open in a new window or go to the window, close the window, and the workspace menu. ⌘/Ctrl-click or middle-click opens a workspace in a new window.
- Unsaved windows can be saved as a workspace from any manager page, and closed after a confirmation.
- **Move to…** on every tab row: to another open window, another workspace (open or closed) or a new window. Live tabs move without reloading; saved tabs arrive pending.
- **Duplicate** a workspace.
- **Resources**: links kept with a workspace in sections, apart from its tabs. Add from open tabs or by address, open or switch to them (⌘/Ctrl-click opens another copy), open all, close all, edit, drag to reorder, move to another workspace, select several.
- **Notes** in sections, saved while typing.
- **Tasks** per workspace with completed tasks kept apart, and **My Tasks**: Today and Soon across every workspace plus tasks of your own; a task can carry a page.
- Tabs, Resources, Notes, Tasks and History views with counts, and a **split view** showing two at once.
- Tab selection with checkboxes and Shift ranges: close, move, copy links or save as resources together. Close duplicate tabs, sort by title or by domain, suspend all tabs, mute playing tabs.
- **Sidebar sections** (create, rename, collapse, reorder, delete, drop a workspace in), an **Archive**, and a **New…** menu for a workspace, a section or a browsing session.
- Workspace **description** and **property fields**, and **space templates** that new workspaces can start from.
- Search across resources, notes, tasks and the tabs of unsaved windows; a leading `tabs`, `resources`, `notes` or `tasks` narrows it.
- Keyboard shortcuts: ⌥T shows the manager tab (opening one if the window has none) and, pressed again, returns to your page, like the toolbar button; ⌥S search, ⌥A previous window, ⌥D save the current tab as a resource. Close workspace and new workspace can be bound in the browser's shortcut settings (browsers allow four suggested keys).
- The manager tab of a workspace window shows the workspace: its icon is the first letter of the name on the workspace's colour (accents and emoji kept whole, white or dark letter by contrast) and its title is the name; both follow renames and colour changes.
- **Reopen after a restart or a crash**: when the browser starts without restoring the session, the workspaces that were open come back, each in its own window with its manager tab and its pages pending, and so do the windows that were not saved as workspaces (recorded as `lastWindows`); the empty window the browser opened instead is closed once they are back. Manager tabs the browser brings back alone (it restores pinned tabs) get their workspace's tabs instead of being mixed in one window; a window closed on purpose is not reopened. On by default, in Settings.
- Settings: open workspaces in a new window or in this window, and suspend tabs left unused for 15 minutes to 4 hours.
- **Automatic backups** outside the browser profile, written in the background by the **Tabfolio helper**, a native messaging host installed once with `npm run helper -- install --id <id>` (the command is shown in Settings): `Tabfolio-latest.json` within a minute of a change of pages or content (switching tabs or a page renaming itself is not one), `Tabfolio-latest.html` and the first state of each hour (24 kept) and of each day (about a month kept), and a README on restoring. No download, save dialog or notification is involved; without the helper nothing is written and Settings show the install command. They hold every workspace and every open window that is not saved, pending tabs under their real URL. Nothing is written while the library is empty, so a reinstalled Tabfolio cannot overwrite the last good backup. Importing a backup brings unsaved windows back as "Recovered window" workspaces. Settings show the last backup and its folder, write one on demand, open the folder and can turn them off.

- **Quick panel** on ⌥D, and a new Quick task command with no key until you bind one in the browser's shortcut settings, over the page you are on: save the tab as a resource of any workspace and section, or move the tab there; add a task for the page with a due date, to a workspace or My Tasks, and see the page's open tasks; suspend the window's other tabs or keep the site from ever being suspended. The toolbar button counts the open tasks attached to the page you are on.
- **Resources follow their page**: when an open page changes its title, the resources named after it take the new title (unread counters such as "(3)" left out). A resource renamed by hand keeps its name.
- **Open only these** on a resource section: the window's tabs are replaced by the section's pages (the first loaded, the rest pending); the previous layout stays in History.
- **Send by email** for a section or a tab selection: a new message with the links.
- **Tab limit and never-suspend sites**: suspend the least recently used tabs once more than 10–100 are loaded, and list sites (subdomains included) that are never suspended; the selected, pinned and playing tabs are never suspended either.
- **Search**: focused while empty, it lists the 15 tabs used last (Enter goes to the first); typed, it also finds pages in the browser history and opens them in this window.
- **Tasks**: due dates (red when due today or overdue), details under the title, and **Mark all incomplete** for checklists.
- **Notes in Markdown**: headings, bold, italic, links, lists, check boxes (ticked in place), quotes and code, shown formatted with an Edit button; a note can fill the window.
- **Merge windows**: bring the pages of other windows into this one (choose them in a list, or **Merge into this window** on a window in the sidebar or a workspace's menu). Tabs move as they are, without reloading; the emptied windows close, and a workspace among them is saved first and stays in Saved.
- **Split windows**: **Split window in two**, **Split window from this tab** and **New window beside** in a tab's or a selection's Move to… menu move pages to a new window placed beside the old one (each takes half of its place when it is at least 1000 px wide).
- **Drag tabs** from any window's Tabfolio page, a workspace's or an unsaved window's: onto a workspace or a window in the sidebar (open or saved), onto the "new window" zone that appears while dragging, or onto another tab of the list to put them before it. Selected tabs move together and keep their order.
- Drag tab rows onto a workspace in the sidebar to move them there. With tabs selected: D saves them as resources, → opens Move to…, Delete closes them, C copies their links, Esc clears the selection.

### Changed

- Menus are placed against the viewport, open upwards near the bottom and support the arrow keys.
- A manager tab opened in a window that is not a workspace (⌥T or the toolbar button) shows that window instead of the first workspace. It never opens a dialog by itself: "Save this window" saves it, with the Workona workspace name filled in when the window holds a Workona tab. An empty window still shows the library.
- Shortcut signals for the manager page (search, new workspace, save) reach only the page of the window they were pressed in.
- Export backup (JSON) now includes sidebar sections, templates and My Tasks.
- ⌥D opens the quick panel instead of saving the tab straight away.
- History keeps the last 100 layouts of a workspace instead of 30.
- New permission `history`, used only to search the browser history from the manager page.
- **Restore from the backup after losing the browser profile**: with an empty library, the manager page (opened by itself when Tabfolio is installed again) offers the helper's latest automatic backup, with its time and counts. Restoring brings back the workspaces, sections, templates and My Tasks, and reopens the workspaces that were open and the unsaved windows, pages pending; windows still open are not opened twice. Declining is remembered for that backup. Backups now record which workspaces were open, and the helper reads a backup back in parts under the browser's 1 MB message limit.
- New permission `nativeMessaging`, used only to hand backup files to the Tabfolio helper. Backups no longer use `downloads` or `downloads.ui`, which are removed: the browser's "ask where to save each file" setting made every backup open a save dialog.
- Tabs moved together arrive in the order they had (they arrived reversed).
- `unlimitedStorage`: a large library no longer runs into the browser's 10 MB extension storage limit.
- A Workona import keeps resources as resources (no longer appended as tabs) and brings sections, notes, tasks, My Tasks and archived workspaces.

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
