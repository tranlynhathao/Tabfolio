// Service worker: records every tracked window into its workspace, opens saved layouts with
// pending tabs, and answers the manager page. All tab work runs through one serial queue.
import * as model from "./model.ts";
import type { Snapshot, Space, Tab, TabGroup } from "./model.ts";
import {
  BACKUP_DIR,
  BACKUP_GAP,
  RETRY_AFTER,
  backupFiles,
  backupKey,
  dayKey,
  hourKey,
  LATEST,
  readWindows,
  tabTotal,
  type BackupContent,
  type BackupState,
} from "./backup.ts";
import {
  DEFAULT_SETTINGS,
  SAVED_LIMIT,
  type SavedRecord,
  type Destination,
  type FoundBackup,
  type Request,
  type RestoreResult,
  type Settings,
  type TabRef,
} from "./messages.ts";
import {
  hasPageAccess,
  isSavable,
  listenForCapture,
  pageText,
  parseFormats,
  readsPage,
  savePage,
  type SavedPage,
  type SaveFormat,
  type SaveOptions,
} from "./capture/save.ts";
import type { Paper } from "./capture/pdf.ts";

const {
  entry,
  workspace,
  record,
  versions,
  readBackup,
  matchTabs,
  backupSignature,
  lazyURL,
  parseLazy,
  latestTabs,
  realURL,
  isColor,
  t,
  readSections,
  readTemplates,
  readTasks,
  renameResources,
  onSites,
  overLimit,
  fromTemplate,
  applyContent,
  cloneContent,
  compactGroups,
  groupFrom,
} = model;
// The end-to-end tests read the model inside the worker.
(globalThis as { TabfolioModel?: typeof model }).TabfolioModel = model;
// ...and run the title lookup that otherwise waits for the browser start or the half-hour alarm.
(globalThis as { TabfolioRefreshTitles?: () => Promise<void> }).TabfolioRefreshTitles = () =>
  refreshTitles();

type BrowserTab = chrome.tabs.Tab;
const api: typeof chrome = (globalThis as { browser?: typeof chrome }).browser ?? chrome;
const home = api.runtime.getURL("workspace.html");
const lazyBase = api.runtime.getURL("lazy.html");
const toEntry = (t: BrowserTab) => entry(t, lazyBase);
const originTab = new Map<number, number>();
const urlOf = (t: { pendingUrl?: string; url?: string }) => t.pendingUrl || t.url || "";
const isHome = (t: { pendingUrl?: string; url?: string }) => urlOf(t).split("#")[0] === home;
const anchored = (t: BrowserTab) => isHome(t) && urlOf(t).includes("#");
const isPending = (t: BrowserTab) => !!parseLazy(lazyBase, urlOf(t));
type Bindings = Record<string, number>;
// Which window each workspace was last saved from, for this browser session. A manager tab
// dragged into another window must not make that window's tabs overwrite the workspace.
const memoryBound: Bindings = {};
async function sessionGet(key: "bound" | "paused"): Promise<Bindings> {
  try {
    return ((await api.storage.session.get(key))[key] as Bindings) || {};
  } catch {
    return key === "bound" ? memoryBound : {};
  }
}
async function sessionSet(key: "bound" | "paused", value: Bindings) {
  try {
    await api.storage.session.set({ [key]: value });
  } catch {
    /* No session storage: the in-memory map is used. */
  }
}
async function bind(id: string, windowId: number) {
  const bound = await sessionGet("bound");
  const paused = await sessionGet("paused");
  bound[id] = windowId;
  delete paused[id];
  await sessionSet("bound", bound);
  await sessionSet("paused", paused);
}
async function unbind(id: string) {
  const bound = await sessionGet("bound");
  const paused = await sessionGet("paused");
  delete bound[id];
  delete paused[id];
  await sessionSet("bound", bound);
  await sessionSet("paused", paused);
}
const alive = (windowId: number) =>
  api.windows.get(windowId).then(
    () => true,
    () => false,
  );
const getSpaces = async (): Promise<Space[]> =>
  ((await api.storage.local.get("spaces")).spaces as Space[] | undefined) || [];
const getSettings = async (): Promise<Settings> => ({
  ...DEFAULT_SETTINGS,
  ...(((await api.storage.local.get("settings")).settings as Partial<Settings> | undefined) || {}),
});
const save = (spaces: Space[]) => api.storage.local.set({ spaces, saveError: "" });
const windowTabs = (windowId: number) => api.tabs.query({ windowId });
let tail: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const work = tail.then(fn);
  tail = work.catch((e: Error) => console.warn("Tabfolio:", e.message));
  return work;
}
async function bindings(id: string): Promise<number[]> {
  const anchors = (await api.tabs.query({})).filter(
    (t) => !t.incognito && urlOf(t) === home + "#" + id,
  );
  return [...new Set(anchors.map((t) => t.windowId))];
}
// Browser shutdown can deliver tab updates while only a fraction of the closing
// window is still queryable. Commit removals only after the window settles.
const pendingRemoval = new Map<number, { layout: string; timer: ReturnType<typeof setTimeout> }>();
const closingWindows = new Set<number>();
function cancelRemoval(id: number) {
  const job = pendingRemoval.get(id);
  if (job) clearTimeout(job.timer);
  pendingRemoval.delete(id);
}
function closing(id: number) {
  closingWindows.add(id);
  originTab.delete(id);
  cancelRemoval(id);
}
async function capture(windowId: number, confirmedLayout?: string) {
  if (closingWindows.has(windowId)) return;
  let tabs: BrowserTab[];
  try {
    tabs = await windowTabs(windowId);
  } catch {
    return;
  } // Closed during a browser event.
  const markers = tabs.filter(anchored);
  if (markers.length !== 1 || tabs.some((t) => t.incognito)) return;
  const id = urlOf(markers[0]).slice(home.length + 1);
  const spaces = await getSpaces();
  const space = spaces.find((s) => s.id === id);
  if (!space || (await bindings(id)).length !== 1) return;
  const bound = (await sessionGet("bound"))[id];
  if (bound !== undefined && bound !== windowId && (await alive(bound))) {
    const paused = await sessionGet("paused");
    if (paused[id] !== windowId) {
      paused[id] = windowId;
      await sessionSet("paused", paused);
    }
    return;
  }
  if (bound !== windowId || (await sessionGet("paused"))[id] !== undefined)
    await bind(id, windowId);
  const pairs = tabs
    .map((tab) => ({ tab, entry: toEntry(tab) }))
    .filter((x): x is { tab: BrowserTab; entry: Tab } => !!x.entry);
  const grouped = model.withGroups(pairs, await windowGroups(windowId));
  const next = grouped.tabs;
  const layout = JSON.stringify(next.map((t) => [t.url, t.pinned]));
  if (next.length < space.current.tabs.length && confirmedLayout !== layout) {
    if (pendingRemoval.get(windowId)?.layout !== layout) {
      cancelRemoval(windowId);
      const timer = setTimeout(() => {
        pendingRemoval.delete(windowId);
        serial(() => capture(windowId, layout)).catch(reportSaveError);
      }, 1250);
      pendingRemoval.set(windowId, { layout, timer });
    }
    return;
  }
  cancelRemoval(windowId);
  // A tab that is not loaded may show its site's generic title: keep the page's own.
  const generic = model.genericTitles([...model.allPages(spaces), ...next]);
  const known = { ...model.ownTitles(spaces, generic), ...(await getTitles()) };
  for (const x of next) x.title = model.betterTitle(x.url, x.title, known[x.url], generic);
  if (!closingWindows.has(windowId) && record(space, next, grouped.groups)) await save(spaces);
}
// The window's tab groups (none where the browser has no tab groups).
const windowGroups = (windowId: number): Promise<model.BrowserGroup[]> =>
  api.tabGroups ? api.tabGroups.query({ windowId }).catch(() => []) : Promise.resolve([]);
// Give a window the saved layout's groups: each saved group gathers its tabs that are in no
// group yet (pinned tabs cannot be grouped). Groups the user already has are left alone.
async function applyGroups(windowId: number, ver: Snapshot) {
  if (!api.tabGroups || !ver.groups?.length) return;
  const live = await windowTabs(windowId);
  const matched = matchTabs(ver.tabs, live, lazyBase);
  for (const [index, g] of ver.groups.entries()) {
    const ids = ver.tabs.flatMap((t, i) => {
      const x = matched[i];
      return t.group === index && x?.id !== undefined && !x.pinned && (x.groupId ?? -1) < 0
        ? [x.id]
        : [];
    });
    if (!ids.length) continue;
    try {
      const id: number = await api.tabs.group({
        tabIds: ids as [number, ...number[]],
        createProperties: { windowId },
      });
      await api.tabGroups.update(id, { title: g.title, color: g.color, collapsed: g.collapsed });
    } catch (e) {
      console.warn("Tabfolio: tab group", (e as Error).message);
    }
  }
}

// --- Page titles (model.ts: genericTitles) ------------------------------------------------------
// "titles" maps a page to the last title it showed while loaded, never a generic one. Pages saved
// with a generic title get it back from there, or from the browser's history.
const TITLE_LIMIT = 5000;
const getTitles = async (): Promise<Record<string, string>> =>
  ((await api.storage.local.get("titles")).titles as Record<string, string> | undefined) || {};
function keepTitles(titles: Record<string, string>, url: string, title: string): boolean {
  if (titles[url] === title) return false;
  delete titles[url]; // newest last, so the oldest go first
  titles[url] = title;
  const urls = Object.keys(titles);
  for (const u of urls.slice(0, Math.max(0, urls.length - TITLE_LIMIT))) delete titles[u];
  return true;
}
function learnTitle(url: string, title: string) {
  serial(async () => {
    const titles = await getTitles();
    if (titles[url] === title) return;
    const spaces = await getSpaces();
    const generic = model.genericTitles(model.allPages(spaces));
    if (model.isGenericTitle(url, title, generic)) return;
    keepTitles(titles, url, title);
    await api.storage.local.set({ titles });
    if (model.improveTitles(spaces, { [url]: title }, generic)) await save(spaces);
  }).catch(reportSaveError);
}
const loadedTitle = (x: BrowserTab) =>
  !x.discarded && x.status === "complete" && !x.incognito && !isPending(x) && !!x.title;
// At start and every half hour: learn the titles of the loaded tabs, take a page's title from
// another workspace that has it, then look up in the history the pages still left with a generic
// one. A page can be in the history under another address with the same id (a chat in a project:
// "/g/<project>/c/<id>" and "/c/<id>"), so the lookup is by that id.
const HISTORY_LOOKUPS = 400;
function refreshTitles() {
  return serial(async () => {
    const [spaces, titles, open] = await Promise.all([
      getSpaces(),
      getTitles(),
      api.tabs.query({}),
    ]);
    const generic = model.genericTitles(model.allPages(spaces));
    let learned = false;
    for (const x of open)
      if (loadedTitle(x) && model.webURL(x.url) && !model.isGenericTitle(x.url!, x.title!, generic))
        learned = keepTitles(titles, x.url!, x.title!) || learned;
    const known = { ...model.ownTitles(spaces, generic), ...titles };
    const vague = [...model.vagueURLs(spaces, generic)].filter((u) => !known[u]);
    let found = 0;
    if (api.history)
      for (const url of vague.slice(0, HISTORY_LOOKUPS)) {
        const items = await api.history
          .search({ text: model.pageKey(url), startTime: 0, maxResults: 50 })
          .catch(() => []);
        const own = (h: chrome.history.HistoryItem) =>
          !!h.url && !!h.title && !model.isGenericTitle(h.url, h.title, generic);
        const hit =
          items.find((h) => own(h) && h.url === url) ||
          items
            .filter((h) => own(h) && model.samePage(url, h.url!))
            .sort((a, b) => (b.lastVisitTime ?? 0) - (a.lastVisitTime ?? 0))[0];
        if (hit) {
          learned = keepTitles(titles, url, hit.title!) || learned;
          found++;
        }
      }
    if (learned) await api.storage.local.set({ titles });
    const fixed = model.improveTitles(spaces, { ...known, ...titles }, generic);
    if (fixed) await save(spaces);
    await api.storage.local.set({
      titlesChecked: { time: Date.now(), vague: vague.length, fromHistory: found, fixed },
    });
  }).catch(reportSaveError);
}
// Record a window as it is now, skipping the delay that guards against browser shutdown.
async function captureNow(windowId: number) {
  const now = (await windowTabs(windowId)).map(toEntry).filter((x): x is Tab => !!x);
  cancelRemoval(windowId);
  await capture(windowId, JSON.stringify(now.map((x) => [x.url, x.pinned])));
}
// Coalesce bursts while retaining one writer, including events arriving during a capture.
const waiting = new Set<number>();
async function reportSaveError(e: Error) {
  try {
    await api.storage.local.set({ saveError: e.message });
  } catch {
    /* Storage unavailable. */
  }
}
function changed(id: number | undefined) {
  trackOpen();
  backupSoon();
  if (!Number.isInteger(id) || (id as number) < 0 || waiting.has(id as number)) return;
  waiting.add(id as number);
  serial(async () => {
    waiting.delete(id as number);
    await capture(id as number);
  }).catch(reportSaveError);
}
api.tabs.onCreated.addListener((t) => changed(t.windowId));
api.tabs.onUpdated.addListener((id, change, t) => {
  if (
    "url" in change ||
    "title" in change ||
    "pinned" in change ||
    "groupId" in change ||
    change.status === "complete"
  )
    changed(t.windowId);
  if (
    "title" in change &&
    t.title &&
    !t.incognito &&
    !t.discarded &&
    model.webURL(t.url) &&
    !isPending(t)
  )
    learnTitle(t.url!, t.title);
  if ("title" in change && t.title && !t.incognito && model.webURL(t.url)) {
    const url = t.url,
      title = t.title;
    serial(async () => {
      const spaces = await getSpaces();
      if (renameResources(spaces, url, title)) await save(spaces);
    }).catch(reportSaveError);
  }
  if ("url" in change && t.active) void badge(t);
});
api.tabs.onActivated.addListener((e) => changed(e.windowId));
// A group renamed, recoloured, folded, created or removed.
for (const ev of ["onCreated", "onUpdated", "onRemoved", "onMoved"] as const)
  api.tabGroups?.[ev].addListener((g: chrome.tabGroups.TabGroup) => changed(g.windowId));
api.tabs.onMoved.addListener((id, e) => changed(e.windowId));
api.tabs.onDetached.addListener((id, e) => changed(e.oldWindowId));
api.tabs.onAttached.addListener((id, e) => changed(e.newWindowId));
api.tabs.onRemoved.addListener((id, e) => {
  if (e.isWindowClosing) closing(e.windowId);
  else changed(e.windowId);
});
api.windows.onRemoved.addListener((id) => {
  closing(id);
  trackOpen();
});
api.windows.onCreated.addListener((w) => {
  if (w.id !== undefined) closingWindows.delete(w.id);
});
// The workspaces open in this session, kept in `lastOpen`, and the windows that hold no
// workspace, with their pages, kept in `lastWindows`, so that a browser start without session
// restore (after a crash, say) can bring them all back. A change is written only after a quiet spell, and never
// while no window is left: when the browser or the machine shuts down, every window closes at
// once and the worker stops before the list would be emptied.
const OPEN_SETTLE = 4000;
let openTimer: ReturnType<typeof setTimeout> | undefined;
let starting = false;
const openIds = async () =>
  [
    ...new Set(
      (await api.tabs.query({}))
        .filter((x) => !x.incognito && anchored(x))
        .map((x) => urlOf(x).slice(home.length + 1)),
    ),
  ].sort();
const lastOpen = async () =>
  ((await api.storage.local.get("lastOpen")).lastOpen as string[] | undefined) ?? [];
function trackOpen() {
  if (starting) return;
  clearTimeout(openTimer);
  openTimer = setTimeout(() => {
    void serial(async () => {
      if (starting) return;
      const ws = await api.windows.getAll({ windowTypes: ["normal"] });
      if (!ws.some((w) => !w.incognito)) return;
      const ids = await openIds();
      if (ids.join() !== (await lastOpen()).join()) await api.storage.local.set({ lastOpen: ids });
      const loose = await unsavedWindows(await getSpaces());
      if (JSON.stringify(loose) !== JSON.stringify(await lastWindows()))
        await api.storage.local.set({ lastWindows: loose });
    });
  }, OPEN_SETTLE);
}
const lastWindows = async () =>
  readWindows({ windows: (await api.storage.local.get("lastWindows")).lastWindows }).map(
    (tabs) => ({ tabs }),
  );
// A recorded window came back with the session when an open window holds at least half of its
// pages (pending ones count under their real URL).
function cameBack(tabs: Tab[], open: BrowserTab[][]): boolean {
  const want = new Set(tabs.map((x) => x.url));
  return open.some((w) => w.filter((x) => want.has(realURL(x, lazyBase))).length * 2 >= want.size);
}
// Open a recorded window again: its active page loads, the others stay pending.
async function reopenWindow(tabs: Tab[]) {
  const active = Math.max(
    0,
    tabs.findIndex((x) => x.active),
  );
  const w = await api.windows.create({ url: tabs[active].url, focused: false });
  if (w?.id === undefined) return;
  const first = (await windowTabs(w.id))[0];
  if (first?.id !== undefined && tabs[active].pinned)
    await api.tabs.update(first.id, { pinned: true });
  await Promise.all(
    tabs.map((x, i) =>
      i === active
        ? null
        : api.tabs.create({
            windowId: w.id,
            url: lazyURL(lazyBase, x),
            pinned: x.pinned,
            active: false,
            ...(i < active ? { index: i } : {}),
          }),
    ),
  );
}
// Wait until the browser has stopped opening restored windows and tabs.
async function settled() {
  let last = "";
  let same = 0;
  for (let i = 0; i < 40 && same < 4; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const sig = (await api.tabs.query({})).map((x) => x.id + urlOf(x)).join();
    same = sig === last ? same + 1 : 0;
    last = sig;
  }
}
/** Wait (up to 5 s) until a window's pages have finished loading: one closed while the browser
 *  is still setting it up at start can leave the browser (or a tool driving it) waiting. */
async function loaded(windowId: number) {
  for (let i = 0; i < 50; i++) {
    const tabs = await api.tabs.query({ windowId }).catch(() => []);
    if (!tabs.length || tabs.every((x) => x.status === "complete")) return;
    await new Promise((r) => setTimeout(r, 100));
  }
}
const BLANK =
  /^(about:blank|about:newtab|chrome:\/\/newtab|brave:\/\/newtab|edge:\/\/newtab|chrome-search:\/\/)/;
// At browser start: every workspace that was open and did not come back with the session opens
// again in its own window, its pages pending. Nothing opens twice: a workspace whose window came
// back with its pages is left alone. Browsers restore pinned tabs even when they do not restore
// the session, so manager tabs can come back alone, several in one window: a manager tab alone
// in a window without pages gets its workspace's tabs there; one that shares its window with
// another workspace's manager tab is closed and its workspace opens in a window of its own.
async function reopenAfterStart() {
  starting = true;
  try {
    const last = await lastOpen();
    const loose = await lastWindows();
    if ((!last.length && !loose.length) || !(await getSettings()).reopenOnStart) return;
    await settled();
    // What the browser opened by itself, before anything is reopened here.
    const atStart = (await api.windows.getAll({ populate: true, windowTypes: ["normal"] })).filter(
      (w) => !w.incognito,
    );
    let reopened = 0;
    await serial(async () => {
      const spaces = await getSpaces();
      for (const id of last) {
        const space = spaces.find((s) => s.id === id);
        if (!space || space.archived) continue;
        const ver = latestTabs(space);
        if (!ver.tabs.length) continue;
        const all = (await api.tabs.query({})).filter((x) => !x.incognito);
        const anchors = all.filter((x) => urlOf(x) === home + "#" + id);
        if (anchors.length > 1) continue;
        try {
          if (!anchors.length) {
            await restore(space, ver, { whole: true });
            reopened++;
            continue;
          }
          const windowId = anchors[0].windowId!;
          const inWindow = all.filter((x) => x.windowId === windowId);
          const shared = inWindow.filter(anchored).length > 1;
          const pages = inWindow.some((x) => toEntry(x) || isPending(x));
          if (!shared && pages) continue;
          if (!shared) {
            await restore(space, ver, { whole: true, into: windowId });
            // The start page the browser opened beside the manager tab is not the workspace's.
            const blank = inWindow.filter((x) => x.id !== undefined && BLANK.test(urlOf(x)));
            if (blank.length) await api.tabs.remove(blank.map((x) => x.id!)).catch(() => {});
            continue;
          }
          await api.tabs.remove(anchors[0].id!);
          await restore(space, ver, { whole: true });
        } catch (e) {
          console.warn("Tabfolio: reopening", space.name, (e as Error).message);
        }
      }
      // The windows that held no workspace, unless the browser brought them back itself.
      const open = atStart.map((w) => w.tabs || []);
      for (const w of loose) {
        if (cameBack(w.tabs, open)) continue;
        try {
          await reopenWindow(w.tabs);
          reopened++;
        } catch (e) {
          console.warn("Tabfolio: reopening a window", (e as Error).message);
        }
      }
      // The empty window the browser opened instead of the session goes once the work is back.
      if (reopened)
        for (const w of atStart) {
          const tabs = w.tabs || [];
          if (w.id !== undefined && tabs.length && tabs.every((x) => BLANK.test(urlOf(x)))) {
            await loaded(w.id);
            await api.windows.remove(w.id).catch(() => {});
          }
        }
    });
  } finally {
    starting = false;
    trackOpen();
  }
}
// A browser start fires onStartup. An extension loaded from the command line (as in the test
// browser) is reported as installed at each start instead; a real first install has no
// `lastOpen` yet, so nothing is reopened then. Reloads and updates ("update") never reopen.
api.runtime.onInstalled.addListener((d) => {
  void buildMenus().catch(() => {});
  if (d.reason === "install") void reopenAfterStart().then(showRestoreOffer);
  void refreshTitles();
});
// Loaded again into a browser whose profile was lost: when the helper still holds a backup, the
// manager page opens to offer it.
async function showRestoreOffer() {
  if (!(await findBackup())) return;
  const win = await api.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null);
  if (win?.id === undefined || win.incognito) return;
  await api.tabs.create({ windowId: win.id, url: home, index: 0, active: true });
}
api.runtime.onStartup.addListener(() => {
  void buildMenus().catch(() => {});
  api.windows
    .getAll()
    .then((ws) =>
      ws.filter((w) => !w.incognito && w.type === "normal").forEach((w) => changed(w.id)),
    );
  void reopenAfterStart();
  void refreshTitles();
});
// The toolbar button and its shortcut (⌥T): show this window's manager tab, opening one if the
// window has none; pressed on the manager tab, go back to the page it was opened from.
async function toggleManager(tab: BrowserTab) {
  if (tab.incognito || tab.windowId === undefined) return;
  const windowId = tab.windowId;
  if (isHome(tab)) {
    const back = originTab.get(windowId);
    if (back !== undefined) await api.tabs.update(back, { active: true }).catch(() => undefined);
    return;
  }
  if (tab.id !== undefined) originTab.set(windowId, tab.id);
  const tabs = await windowTabs(windowId);
  const manager = tabs.find(isHome);
  if (manager?.id !== undefined) await api.tabs.update(manager.id, { active: true });
  else await api.tabs.create({ windowId, url: home, index: 0 });
  // Nothing else: saving a window is only ever asked for with "Save this window".
}
api.action.onClicked.addListener((tab) => {
  void serial(() => toggleManager(tab));
});
const QUIET: RestoreResult = { added: 0, loaded: 0, pending: 0, focused: true };
// Open a workspace in the manager's own window, as Workona does. The workspace the window holds
// is recorded first; then every other tab closes and the new layout opens pending around its
// active page. A window with unsaved web pages is refused, so nothing is lost.
async function switchWindow(
  spaces: Space[],
  space: Space,
  manager: BrowserTab,
  eager: boolean,
): Promise<RestoreResult> {
  const windowId = manager.windowId;
  if (manager.id === undefined || windowId === undefined) throw Error(t("errNormalWindow"));
  const elsewhere = await bindings(space.id);
  if (elsewhere.length > 1) throw Error(t("errTwoWindows"));
  if (elsewhere.length) {
    await api.windows.update(elsewhere[0], { focused: true });
    return { ...QUIET, elsewhere: elsewhere[0] !== windowId };
  }
  const tabs = await windowTabs(windowId);
  if (tabs.some((x) => x.incognito)) throw Error(t("errNormalWindow"));
  const markers = tabs.filter(anchored);
  const oldId = markers.length === 1 ? urlOf(markers[0]).slice(home.length + 1) : null;
  const old = oldId ? spaces.find((s) => s.id === oldId) : undefined;
  const held = !!old && (await bindings(old.id)).length === 1;
  if (markers.length > 1 || (!held && tabs.some((x) => toEntry(x))))
    throw Error(t("errSwitchUnsaved"));
  if (old && held) {
    await captureNow(windowId);
    await unbind(old.id);
  }
  // The manager tab carries the new anchor before anything closes, so the window never holds
  // the old workspace's anchor with a partial set of tabs.
  cancelRemoval(windowId);
  await api.tabs.update(manager.id, { url: home + "#" + space.id, pinned: true });
  await bind(space.id, windowId);
  const rest = tabs.filter((x) => x.id !== undefined && x.id !== manager.id).map((x) => x.id!);
  if (rest.length) await api.tabs.remove(rest);
  const ver = latestTabs(space);
  if (!ver.tabs.length) return { added: 0, loaded: 0, pending: 0, focused: false };
  return restore(space, ver, { eager, whole: true, into: windowId });
}
// Move tabs between windows and workspaces. Live tabs keep their page (no reload); saved
// tabs arrive pending, or as entries in a closed workspace's layout. Each layout changes once.
// With `asGroup` the tabs are one browser tab group and arrive as one: same name, colour and
// folded state, in their order.
interface Moving {
  tab: Tab;
  live?: BrowserTab;
  source?: { space: Space; ver: Snapshot; index: number };
}
async function resolveRef(spaces: Space[], from: TabRef): Promise<Moving> {
  if ("tabId" in from) {
    const live = await api.tabs.get(from.tabId).catch(() => undefined);
    const tab = live ? toEntry(live) : null;
    if (!tab || !live || live.id === undefined || live.incognito) throw Error(t("errTabChanged"));
    return { tab, live };
  }
  const space = spaces.find((s) => s.id === from.id);
  if (!space) throw Error(t("errMissing"));
  const ver = versions(space).find((v) => v.time === from.time);
  if (!ver || ver.time !== latestTabs(space).time) throw Error(t("errChanged"));
  const tab = ver.tabs[from.index];
  if (!tab) throw Error(t("errTabChanged"));
  const open = await bindings(space.id);
  const live =
    open.length === 1
      ? matchTabs(ver.tabs, await windowTabs(open[0]), lazyBase)[from.index]
      : undefined;
  if (live?.id !== undefined) return { tab, live };
  return { tab, source: { space, ver, index: from.index } };
}
// The group a moving tab is in: the live browser group, or the one its saved layout marks.
async function groupOfMoving(m: Moving): Promise<TabGroup | undefined> {
  const gid = m.live?.groupId;
  if (gid !== undefined && gid >= 0) {
    const g = await api.tabGroups.get(gid).catch(() => null);
    if (g) return groupFrom(g);
  }
  const s = m.source;
  const index = s?.ver.tabs[s.index]?.group;
  return s && index !== undefined ? s.ver.groups?.[index] : undefined;
}
async function moveTabs(spaces: Space[], refs: TabRef[], to: Destination, asGroup = false) {
  const moving: Moving[] = [];
  for (const ref of refs) moving.push(await resolveRef(spaces, ref));
  let windowId: number | undefined;
  let target: Space | undefined;
  if ("windowId" in to) windowId = to.windowId;
  else if ("id" in to) {
    target = spaces.find((s) => s.id === to.id);
    if (!target) throw Error(t("errMissing"));
    const open = await bindings(target.id);
    if (open.length > 1) throw Error(t("errTwoWindows"));
    windowId = open[0];
  }
  const todo = moving.filter(
    (m) =>
      !(m.source && target?.id === m.source.space.id) &&
      !(m.live && windowId !== undefined && m.live.windowId === windowId),
  );
  if (!todo.length) return;
  // They arrive in the order they had, whatever order they were given in.
  const place = (m: Moving) => m.live?.index ?? m.source?.index ?? 0;
  todo.sort((a, b) => place(a) - place(b));
  const group = asGroup ? await groupOfMoving(todo[0]) : undefined;
  // Tabs that reached the destination window, to be grouped there.
  const arrived: number[] = [];
  const all = [...todo];
  if ("newWindow" in to) {
    const [first, ...rest] = todo;
    const w = first.live
      ? await api.windows.create({ tabId: first.live.id })
      : await api.windows.create({ url: first.tab.url });
    windowId = w?.id;
    if (windowId === undefined) throw Error(t("errNormalWindow"));
    const firstId = first.live?.id ?? w?.tabs?.[0]?.id;
    if (firstId !== undefined) arrived.push(firstId);
    todo.splice(0, todo.length, ...rest);
  } else if (windowId !== undefined) {
    if ((await windowTabs(windowId).catch(() => [])).some((x) => x.incognito))
      throw Error(t("errNormalWindow"));
  }
  let dirty = false;
  const leaving: number[] = [];
  if (windowId !== undefined) {
    for (const m of todo) {
      if (m.live) {
        await api.tabs.move(m.live.id!, { windowId, index: -1 });
        if (m.live.pinned) await api.tabs.update(m.live.id!, { pinned: true });
        arrived.push(m.live.id!);
      } else {
        const made = await api.tabs.create({
          windowId,
          url: lazyURL(lazyBase, m.tab),
          pinned: m.tab.pinned,
          active: false,
        });
        if (made?.id !== undefined) arrived.push(made.id);
      }
    }
    if (group && arrived.length) await regroup(arrived, windowId, group);
  } else if (target) {
    const latest = latestTabs(target);
    const next = latest.tabs.map((x) => ({ ...x }));
    const groups = [...(latest.groups ?? [])];
    // A tab's old group index belonged to another layout; a group moving whole gets its own.
    const index = group ? groups.push(group) - 1 : undefined;
    for (const m of todo) {
      next.push({ ...m.tab, active: false, group: index });
      if (m.live) leaving.push(m.live.id!);
    }
    dirty = record(target, next, group ? groups : undefined) || dirty;
  }
  // Saved tabs leave their source layouts, one change per workspace.
  const bySource = new Map<Space, { ver: Snapshot; drop: Set<number> }>();
  for (const m of all)
    if (m.source) {
      const entry = bySource.get(m.source.space) ?? { ver: m.source.ver, drop: new Set<number>() };
      entry.drop.add(m.source.index);
      bySource.set(m.source.space, entry);
    }
  for (const [space, { ver, drop }] of bySource) {
    // A group whose last tab left is no longer part of the layout.
    const rest = compactGroups(
      ver.tabs.filter((_, i) => !drop.has(i)),
      ver.groups,
    );
    dirty = record(space, rest.tabs, rest.groups) || dirty;
  }
  if (dirty) await save(spaces);
  // Live tabs that went into a closed workspace's layout leave their windows last.
  if (leaving.length) await api.tabs.remove(leaving);
}
// The tabs become one group in their window, named, coloured and folded like the one they left.
async function regroup(tabIds: number[], windowId: number, g: TabGroup) {
  const ids = [] as number[];
  for (const id of tabIds) {
    const x = await api.tabs.get(id).catch(() => undefined);
    if (x && !x.pinned) ids.push(id); // a pinned tab cannot be in a group
  }
  if (!ids.length) return;
  const gid = await api.tabs.group({
    tabIds: ids as [number, ...number[]],
    createProperties: { windowId },
  });
  await api.tabGroups.update(gid, { title: g.title, color: g.color });
  // The browser refuses to fold a group holding the window's selected tab: keep it open then.
  if (g.collapsed) await api.tabGroups.update(gid, { collapsed: true }).catch(() => undefined);
}
// Merge and split windows. Tabs move between windows as they are (no reload, pending tabs stay
// pending); manager tabs never move, so each workspace keeps its own window or none.
const blankPage = (x: BrowserTab) =>
  /^(?:(?:chrome|brave|edge):\/\/newtab\/?|about:(?:blank|newtab))$/.test(urlOf(x));
async function moveInto(tabs: BrowserTab[], windowId: number, index = -1) {
  for (const x of tabs) {
    if (x.id === undefined) continue;
    await api.tabs.move(x.id, { windowId, index });
    if (x.pinned) await api.tabs.update(x.id, { pinned: true });
  }
}
async function normalWindow(windowId: number) {
  const w = await api.windows.get(windowId).catch(() => null);
  if (!w || w.type !== "normal" || w.incognito) throw Error(t("errNormalWindow"));
  return w;
}
// Every page of the other windows comes to `into`, in their order; the emptied windows close.
// A workspace window among them is saved first, so its workspace stays in Saved as it was.
async function mergeWindows(from: number[], into: number) {
  await normalWindow(into);
  let windows = 0,
    tabs = 0;
  for (const id of new Set(from)) {
    if (id === into) continue;
    const w = await api.windows.get(id).catch(() => null);
    if (!w || w.type !== "normal" || w.incognito) continue;
    const all = await windowTabs(id);
    if (all.some(anchored)) await captureNow(id);
    // Its own tab events must not overwrite the saved layout while the pages leave.
    closing(id);
    const pages = all.filter((x) => !isHome(x) && !blankPage(x));
    await moveInto(pages, into);
    tabs += pages.length;
    windows++;
    await api.windows.remove(id).catch(() => undefined);
  }
  if (windows) await api.windows.update(into, { focused: true });
  return { windows, tabs };
}
// The chosen pages go to a new window. With `beside`, the two windows share the old one's
// place on screen, left and right, when it is wide enough for two (browsers keep windows at
// least 500 px wide).
async function splitWindow(windowId: number, tabIds: number[], beside: boolean) {
  const w = await normalWindow(windowId);
  const pages = (await windowTabs(windowId)).filter((x) => !isHome(x));
  const wanted = new Set(tabIds);
  const moving = pages.filter((x) => x.id !== undefined && wanted.has(x.id));
  if (!moving.length) throw Error(t("errTabChanged"));
  if (moving.length === pages.length) throw Error(t("errSplitAll"));
  const rect =
    beside && w.width !== undefined && w.width >= 1000 && w.left !== undefined
      ? { left: w.left, top: w.top ?? 0, width: w.width, height: w.height ?? 800 }
      : null;
  const half = rect ? Math.floor(rect.width / 2) : 0;
  if (rect && w.state !== "normal") await api.windows.update(windowId, { state: "normal" });
  const [first, ...rest] = moving;
  const where = rect
    ? { left: rect.left + half, top: rect.top, width: half, height: rect.height }
    : {};
  const created =
    (await api.windows
      .create({ tabId: first.id, focused: true, ...where })
      .catch(() => (rect ? api.windows.create({ tabId: first.id, focused: true }) : null))) ?? null;
  if (created?.id === undefined) throw Error(t("errNormalWindow"));
  if (first.pinned) await api.tabs.update(first.id!, { pinned: true });
  await moveInto(rest, created.id);
  await api.tabs.update(first.id!, { active: true });
  if (rect)
    await api.windows
      .update(windowId, { left: rect.left, top: rect.top, width: half, height: rect.height })
      .catch(() => undefined);
  await api.windows.update(created.id, { focused: true });
  return { windowId: created.id, count: moving.length };
}
// Tidy a workspace's tabs. In an open window the tabs themselves move or close (autosave
// records it); for a closed workspace the saved layout changes.
const hostKey = (url: string) => new URL(url).hostname.replace(/^www\./, "");
function arranged(tabs: Tab[], how: "alpha" | "domain" | "dedupe"): number[] {
  const order = tabs.map((_, i) => i);
  if (how === "dedupe") {
    const seen = new Set<string>();
    return order.filter((i) => !seen.has(tabs[i].url) && !!seen.add(tabs[i].url));
  }
  const key = (i: number) =>
    how === "alpha"
      ? tabs[i].title.toLocaleLowerCase()
      : hostKey(tabs[i].url) + "\u0000" + tabs[i].title.toLocaleLowerCase();
  // Pinned tabs stay first, as the browser requires.
  return order.sort(
    (a, b) =>
      Number(tabs[b].pinned) - Number(tabs[a].pinned) || key(a).localeCompare(key(b)) || a - b,
  );
}
async function arrange(spaces: Space[], space: Space, how: "alpha" | "domain" | "dedupe") {
  const open = await bindings(space.id);
  const ver = latestTabs(space);
  if (open.length === 1) {
    const live = (await windowTabs(open[0]))
      .filter((x) => toEntry(x))
      .sort((a, b) => a.index - b.index);
    const tabs = live.map((x) => toEntry(x)!);
    const keep = arranged(tabs, how);
    if (how === "dedupe") {
      const drop = live.filter((_, i) => !keep.includes(i)).map((x) => x.id!);
      if (drop.length) await api.tabs.remove(drop);
      return drop.length;
    }
    const first = Math.min(...live.map((x) => x.index));
    for (const [n, i] of keep.entries()) await api.tabs.move(live[i].id!, { index: first + n });
    return keep.length;
  }
  const keep = arranged(ver.tabs, how);
  const next = keep.map((i) => ver.tabs[i]);
  if (record(space, next, ver.groups)) await save(spaces);
  return how === "dedupe" ? ver.tabs.length - next.length : next.length;
}
async function anchor(windowId: number, id: string, active = true) {
  const tabs = await windowTabs(windowId);
  if (tabs.some(anchored)) throw Error(t("errWindowBound"));
  const manager = tabs.find(isHome);
  const args = { url: home + "#" + id, pinned: true, active };
  if (manager?.id !== undefined) await api.tabs.update(manager.id, args);
  else await api.tabs.create({ ...args, windowId });
  await bind(id, windowId);
}
// Open a saved layout. Only the selected page loads; the others become pending tabs that load
// when the user selects them, unless `eager` asks for every page now. Tabs already in the
// window are reused, never duplicated, and loaded pages are never reloaded.
async function restore(
  space: Space,
  ver: Snapshot,
  {
    one,
    eager = false,
    whole = false,
    into,
  }: { one?: number; eager?: boolean; whole?: boolean; into?: number },
): Promise<RestoreResult> {
  // `into`: the window was just bound and its anchor may not be visible to queries yet.
  const windows = into !== undefined ? [into] : await bindings(space.id);
  if (windows.length > 1) throw Error(t("errTwoWindows"));
  const selected = one !== undefined ? [ver.tabs[one]] : ver.tabs;
  if (!selected.length || !selected[0]) throw Error(t("errNoTabs"));
  // One page that is already open somewhere: switch to it instead of loading it again.
  if (one !== undefined && !eager && (await getSettings()).preferExisting) {
    const inBound = windows.length
      ? matchTabs([selected[0]], await windowTabs(windows[0]), lazyBase)[0]
      : null;
    if (!inBound) {
      const elsewhere = (await api.tabs.query({}))
        .filter(
          (x) => !x.incognito && x.id !== undefined && realURL(x, lazyBase) === selected[0].url,
        )
        .sort((a, b) => Number(isPending(a)) - Number(isPending(b)))[0];
      if (elsewhere?.id !== undefined && elsewhere.windowId !== undefined) {
        await api.tabs.update(elsewhere.id, { active: true });
        await api.windows.update(elsewhere.windowId, { focused: true });
        return { added: 0, loaded: 0, pending: 0, focused: true, elsewhere: true };
      }
    }
  }
  if (one !== undefined && !windows.length && !whole) {
    await api.windows.create({ url: selected[0].url });
    return { added: 1, loaded: 1, pending: 0, focused: false };
  }
  let windowId = windows[0];
  const fresh = windowId === undefined;
  if (fresh) {
    const w = await api.windows.create({ url: home + "#" + space.id });
    if (w?.id === undefined) throw Error(t("errNormalWindow"));
    windowId = w.id;
    const marker = (await windowTabs(windowId)).find(isHome);
    if (marker?.id !== undefined) await api.tabs.update(marker.id, { pinned: true });
    await bind(space.id, windowId);
  }
  const saved = ver.tabs.findIndex((t) => t.active);
  const activeIndex = one ?? (saved < 0 ? 0 : saved);
  if (fresh) {
    // Show the selected page first so it loads as the foreground tab, then insert the others
    // around it. The window holds only the pinned manager tab, at index 0.
    const first = ver.tabs[activeIndex];
    await api.tabs.create({
      windowId,
      url: first.url,
      pinned: first.pinned,
      active: true,
    });
    await api.windows.update(windowId, { focused: true });
    // Calls are issued in order, so the tabs keep the saved order.
    const created = await Promise.all(
      ver.tabs.map((t, i) =>
        i === activeIndex
          ? null
          : api.tabs.create({
              windowId,
              url: eager ? t.url : lazyURL(lazyBase, t),
              pinned: t.pinned,
              active: false,
              ...(i < activeIndex ? { index: 1 + i } : {}),
            }),
      ),
    );
    const others = created.filter(Boolean).length;
    await applyGroups(windowId, ver);
    return {
      added: others + 1,
      loaded: eager ? others + 1 : 1,
      pending: eager ? 0 : others,
      focused: false,
    };
  }
  const existing = await windowTabs(windowId);
  const matches = matchTabs(ver.tabs, existing, lazyBase);
  const targets = one !== undefined ? [one] : ver.tabs.map((t, i) => i);
  let added = 0,
    loaded = 0,
    pending = 0;
  for (const i of targets) {
    const t = ver.tabs[i];
    const real = eager || i === activeIndex;
    const match = matches[i];
    if (match) {
      if (eager && isPending(match) && match.id !== undefined) {
        await api.tabs.update(match.id, { url: t.url });
        loaded++;
      }
      continue;
    }
    const options: chrome.tabs.CreateProperties = {
      windowId,
      url: real ? t.url : lazyURL(lazyBase, t),
      pinned: t.pinned,
      active: false,
    };
    const next = matches.slice(i + 1).find(Boolean);
    if (next?.id !== undefined) options.index = (await api.tabs.get(next.id)).index;
    matches[i] = await api.tabs.create(options);
    added++;
    if (real) loaded++;
    else pending++;
  }
  if (one === undefined) await applyGroups(windowId, ver);
  // A pending tab loads itself once it becomes the selected tab.
  const active = matches[activeIndex] || matches.find(Boolean);
  if (active?.id !== undefined) await api.tabs.update(active.id, { active: true });
  await api.windows.update(windowId, { focused: true });
  return { added, loaded, pending, focused: !added && !loaded };
}
// The quick panel (toolbar popup or its small window) may save, move and add tasks only.
const quickPage = api.runtime.getURL("quick.html");
const QUICK_OPS = new Set(["saveTab", "addTask", "moveTab", "settings"]);
async function handle(
  m: Request,
  sender: chrome.runtime.MessageSender,
  trusted = false,
): Promise<unknown> {
  const quick = (sender.url || "").split(/[?#]/)[0] === quickPage && QUICK_OPS.has(m.op);
  if (!trusted && !quick && (!sender.tab || sender.tab.incognito || !isHome({ url: sender.url })))
    throw Error(t("errNormalWindow"));
  if (m.op === "savePage")
    return savePageOf(m.tabId, { formats: parseFormats(m.format), activate: true });
  const spaces = await getSpaces();
  if (m.op === "saveTab") {
    const target = spaces.find((s) => s.id === m.id);
    if (!target) throw Error(t("errMissing"));
    const entry = toEntry(await api.tabs.get(m.tabId));
    if (!entry) throw Error(t("errNoPage"));
    const added = keepResource(target, entry, m.section);
    if (added) await save(spaces);
    return { added };
  }
  if (m.op === "addTask") {
    const title = String(m.title ?? "")
      .trim()
      .slice(0, 1000);
    if (!title) throw Error(t("errEmptyTask"));
    const task: model.Task = { id: model.uid(), title, done: false, created: Date.now() };
    if (model.webURL(m.url)) {
      task.url = m.url;
      if (m.linkTitle) task.linkTitle = String(m.linkTitle).slice(0, 500);
    }
    if (typeof m.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(m.due)) task.due = m.due;
    if (m.id) {
      const target = spaces.find((s) => s.id === m.id);
      if (!target) throw Error(t("errMissing"));
      target.tasks = [...(target.tasks ?? []), task];
      await save(spaces);
    } else {
      const own = readTasks((await api.storage.local.get("tasks")).tasks);
      await api.storage.local.set({ tasks: [...own, task] });
    }
    return { ok: true };
  }
  if (m.op === "settings") {
    await api.storage.local.set({ settings: { ...(await getSettings()), ...m.settings } });
    return { ok: true };
  }
  if (m.op === "backup") return backupNow(true);
  if (m.op === "helper") {
    try {
      const reply = await helper({ op: m.show ? "show" : "ping" });
      return { installed: true, dir: reply.dir };
    } catch (e) {
      return {
        installed: (e as { missing?: boolean }).missing !== true,
        error: (e as Error).message,
      };
    }
  }
  if (m.op === "reorder") {
    const byId = new Map(spaces.map((s) => [s.id, s]));
    const ordered = m.ids.map((id) => byId.get(id)).filter((s): s is Space => !!s);
    const rest = spaces.filter((s) => !m.ids.includes(s.id));
    if (ordered.length !== spaces.length - rest.length) throw Error(t("errChanged"));
    await save([...ordered, ...rest]);
    return { ok: true };
  }
  if (m.op === "create") {
    const windowId = m.windowId ?? sender.tab!.windowId;
    const tabs = await windowTabs(windowId);
    if (tabs.some(anchored)) throw Error(t("errWindowSaved"));
    const web = tabs.filter((t) => toEntry(t));
    const chosen =
      web.find((t) => t.active) ||
      web.find((t) => t.id === originTab.get(windowId)) ||
      web.reduce<BrowserTab | null>(
        (last, t) => (!last || (t.lastAccessed || 0) > (last.lastAccessed || 0) ? t : last),
        null,
      );
    const s = workspace(
      m.name,
      web.map((t) => ({ ...(toEntry(t) as Tab), active: t.id === chosen?.id })),
    );
    await save([...spaces, s]);
    // Saving another window from here adds its manager tab quietly, in the background.
    await anchor(windowId, s.id, windowId === sender.tab!.windowId);
    return { id: s.id };
  }
  if (m.op === "import") {
    const incoming = readBackup(m.data);
    // Remap imported IDs, including for backups from another browser. Never bind or replace a live window.
    const keys = new Set(spaces.map(backupSignature));
    const additions = incoming.filter((s) => {
      const k = backupSignature(s);
      if (keys.has(k)) return false;
      keys.add(k);
      return true;
    });
    // Sections, templates and My Tasks join by id; existing entries are kept.
    const raw = (m.data ?? {}) as { sections?: unknown; templates?: unknown; tasks?: unknown };
    const stored = await api.storage.local.get(["sections", "templates", "tasks"]);
    const merge = <T extends { id: string }>(have: T[], add: T[]) => {
      const ids = new Set(have.map((x) => x.id));
      return [...have, ...add.filter((x) => !ids.has(x.id))];
    };
    const meta: Record<string, unknown> = {};
    if (Array.isArray(raw.sections))
      meta.sections = merge(readSections(stored.sections), readSections(raw.sections));
    if (Array.isArray(raw.templates))
      meta.templates = merge(readTemplates(stored.templates), readTemplates(raw.templates));
    if (Array.isArray(raw.tasks)) meta.tasks = merge(readTasks(stored.tasks), readTasks(raw.tasks));
    if (Object.keys(meta).length) await api.storage.local.set(meta);
    // An automatic backup also holds the windows that were open but not saved: each comes back
    // as a workspace named after the backup's time, so importing the same file twice adds nothing.
    const created = new Date(String((m.data as { created?: unknown })?.created ?? ""));
    const when = Number.isNaN(created.getTime())
      ? ""
      : created.toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
    readWindows(m.data).forEach((tabs, i) => {
      const s = workspace(t("recoveredWindow", [String(i + 1), when]), tabs);
      const k = backupSignature(s);
      if (keys.has(k)) return;
      keys.add(k);
      additions.push(s);
    });
    if (additions.length) await save([...spaces, ...additions]);
    return { count: additions.length, id: additions[0]?.id };
  }
  if (m.op === "findBackup") return findBackup();
  if (m.op === "restoreBackup") return restoreBackup();
  if (m.op === "dismissBackup") {
    await api.storage.local.set({ restoreDismissed: String(m.created) });
    return { ok: true };
  }
  if (m.op === "moveTab") {
    await moveTabs(spaces, Array.isArray(m.from) ? m.from : [m.from], m.to, m.group === true);
    return { ok: true };
  }
  if (m.op === "meta") {
    const next: Record<string, unknown> = {};
    if (m.sections !== undefined) next.sections = readSections(m.sections);
    if (m.templates !== undefined) next.templates = readTemplates(m.templates);
    if (m.tasks !== undefined) next.tasks = readTasks(m.tasks);
    await api.storage.local.set(next);
    // A deleted section releases its workspaces.
    if (next.sections) {
      const ids = new Set((next.sections as { id: string }[]).map((x) => x.id));
      let changed = false;
      for (const s of spaces)
        if (s.section && !ids.has(s.section)) {
          delete s.section;
          changed = true;
        }
      if (changed) await save(spaces);
    }
    return { ok: true };
  }
  if (m.op === "newSpace") {
    const templates = readTemplates((await api.storage.local.get("templates")).templates);
    const tpl = m.template ? templates.find((x) => x.id === m.template) : undefined;
    const s = tpl ? fromTemplate(tpl, m.name) : workspace(m.name);
    const sections = readSections((await api.storage.local.get("sections")).sections);
    if (m.section && sections.some((x) => x.id === m.section)) s.section = m.section;
    await save([...spaces, s]);
    return { id: s.id };
  }
  if (m.op === "merge") {
    const into = m.into ?? sender.tab?.windowId;
    if (into === undefined) throw Error(t("errNormalWindow"));
    return mergeWindows(Array.isArray(m.from) ? m.from : [], into);
  }
  if (m.op === "split") return splitWindow(m.windowId, m.tabIds, m.beside !== false);
  const space = spaces.find((s) => s.id === m.id);
  if (!space) throw Error(t("errMissing"));
  if (m.op === "switch") return switchWindow(spaces, space, sender.tab!, m.eager === true);
  if (m.op === "content") {
    // Archiving an open workspace saves and closes its window first.
    if (m.patch.archived === true) {
      const open = await bindings(space.id);
      if (open.length === 1) {
        await captureNow(open[0]);
        closing(open[0]);
        await api.windows.remove(open[0]);
      }
    }
    const fresh = await getSpaces();
    const target = fresh.find((s) => s.id === space.id);
    if (!target) throw Error(t("errMissing"));
    applyContent(target, m.patch);
    await save(fresh);
    return { ok: true };
  }
  if (m.op === "arrange") return { count: await arrange(spaces, space, m.how) };
  if (m.op === "openOnly") {
    const sec = space.resources?.find((x) => x.id === m.section);
    const open = await bindings(space.id);
    if (!sec?.items.length || open.length !== 1) return { count: 0 };
    const windowId = open[0];
    // The layout before is kept in History.
    await captureNow(windowId);
    const old = (await windowTabs(windowId)).filter((x) => !isHome(x) && x.id !== undefined);
    for (const [i, r] of sec.items.entries())
      await api.tabs.create({
        windowId,
        url: i === 0 ? r.url : lazyURL(lazyBase, { url: r.url, title: r.title }),
        active: i === 0,
      });
    if (old.length) await api.tabs.remove(old.map((x) => x.id!));
    return { count: sec.items.length };
  }
  if (m.op === "suspend") {
    const open = await bindings(space.id);
    if (open.length !== 1) return { count: 0 };
    const never = (await getSettings()).neverSuspend ?? [];
    const tabs = (await windowTabs(open[0])).filter(
      (x) =>
        !x.active &&
        !x.discarded &&
        !isPending(x) &&
        !isHome(x) &&
        toEntry(x) &&
        !onSites(urlOf(x), never),
    );
    let count = 0;
    for (const x of tabs) if (await api.tabs.discard(x.id!).catch(() => undefined)) count++;
    return { count };
  }
  if (m.op === "closeTabs") {
    const ver = versions(space).find((v) => v.time === m.time);
    if (!ver || ver.time !== latestTabs(space).time) throw Error(t("errChanged"));
    const drop = new Set(m.indexes.filter((i) => Number.isInteger(i) && ver.tabs[i]));
    const open = await bindings(space.id);
    const live = open.length === 1 ? matchTabs(ver.tabs, await windowTabs(open[0]), lazyBase) : [];
    const liveIds = [...drop].map((i) => live[i]?.id).filter((x): x is number => x !== undefined);
    const savedOnly = [...drop].filter((i) => live[i]?.id === undefined);
    if (savedOnly.length) {
      const gone = new Set(savedOnly);
      if (
        record(
          space,
          ver.tabs.filter((_, i) => !gone.has(i)),
          ver.groups,
        )
      )
        await save(spaces);
    }
    if (liveIds.length) await api.tabs.remove(liveIds);
    return { count: drop.size };
  }
  if (m.op === "duplicate") {
    const copy = {
      ...workspace(
        t("copyName", [space.name]).slice(0, 100),
        latestTabs(space).tabs.map((x) => ({ ...x })),
        space.color,
      ),
      ...cloneContent({
        resources: space.resources ?? [],
        notes: space.notes ?? [],
        tasks: space.tasks ?? [],
        props: space.props ?? [],
        description: space.description,
      }),
    };
    if (space.section) copy.section = space.section;
    if (latestTabs(space).groups) copy.current.groups = latestTabs(space).groups;
    spaces.splice(spaces.indexOf(space) + 1, 0, copy);
    await save(spaces);
    return { id: copy.id };
  }
  if (m.op === "rename") {
    const name = typeof m.name === "string" ? m.name.trim().slice(0, 100) : "";
    if (!name) throw Error(t("errName"));
    space.name = name;
    await save(spaces);
    return { ok: true };
  }
  if (m.op === "color") {
    if (m.color === null) delete space.color;
    else if (isColor(m.color)) space.color = m.color;
    await save(spaces);
    return { ok: true };
  }
  if (m.op === "delete") {
    const windows = await bindings(space.id);
    // Unpin and release the manager tabs so the window becomes an ordinary window.
    for (const w of windows) {
      for (const tab of (await windowTabs(w)).filter(anchored))
        if (tab.id !== undefined) await api.tabs.update(tab.id, { url: home, pinned: false });
    }
    await save(spaces.filter((s) => s.id !== space.id));
    return { ok: true };
  }
  if (m.op === "removeTab") {
    const ver = versions(space).find((v) => v.time === m.time);
    if (!ver || ver.time !== latestTabs(space).time) throw Error(t("errChanged"));
    if (!Number.isInteger(m.index) || !ver.tabs[m.index]) throw Error(t("errTabChanged"));
    const windows = await bindings(space.id);
    if (windows.length === 1) {
      // The window is open: closing the live tab is the edit, autosave records it.
      const live = matchTabs(ver.tabs, await windowTabs(windows[0]), lazyBase)[m.index];
      if (live?.id !== undefined) {
        await api.tabs.remove(live.id);
        return { ok: true };
      }
    }
    const next = ver.tabs.filter((_, i) => i !== m.index);
    if (record(space, next, ver.groups)) await save(spaces);
    return { ok: true };
  }
  if (m.op === "adopt") {
    if ((await bindings(space.id)).length) throw Error(t("errSpaceOpen"));
    const tabs = await windowTabs(m.windowId);
    if (tabs.some((x) => x.incognito)) throw Error(t("errNormalWindow"));
    // The manager tab joins quietly; the window's live tabs become the layout, the imported
    // one stays in history.
    await anchor(m.windowId, space.id, false);
    await capture(m.windowId);
    return { ok: true };
  }
  if (m.op === "closeWindow") {
    const windows = await bindings(space.id);
    if (windows.length !== 1) return { closed: false };
    const w = windows[0];
    await captureNow(w);
    closing(w);
    await api.windows.remove(w);
    return { closed: true };
  }
  if (m.op === "restore") {
    const ver = versions(space).find((v) => v.time === m.time);
    if (!ver) throw Error(t("errChanged"));
    if (m.one !== undefined && (!Number.isInteger(m.one) || !ver.tabs[m.one]))
      throw Error(t("errTabChanged"));
    // One page of the workspace's latest layout opens the whole workspace, pending except that page.
    const whole = m.one === undefined || ver.time === latestTabs(space).time;
    // Keep the requested version available during partial restore or browser interruption.
    if (whole && ver.tabs.length && space.recovery?.time !== ver.time) {
      const copy = {
        ...space,
        history: [ver, ...space.history.filter((v) => v.time !== ver.time)].slice(
          0,
          model.HISTORY_LIMIT,
        ),
      };
      await save(spaces.map((s) => (s.id === space.id ? copy : s)));
    }
    return restore(space, ver, { one: m.one, eager: m.eager === true, whole });
  }
  throw Error(t("errBadAction"));
}
// Recently focused normal windows, newest first, for the "switch back" shortcut.
const recent: number[] = [];
api.windows.onFocusChanged?.addListener((id) => {
  if (id === api.windows.WINDOW_ID_NONE) return;
  const at = recent.indexOf(id);
  if (at >= 0) recent.splice(at, 1);
  recent.unshift(id);
  recent.length = Math.min(recent.length, 20);
});
api.windows.onRemoved.addListener((id) => {
  const at = recent.indexOf(id);
  if (at >= 0) recent.splice(at, 1);
});
// A short badge on the toolbar button confirms a shortcut ("✓") or says it had nothing to do.
async function flash(text: string) {
  try {
    await api.action.setBadgeText({ text });
    setTimeout(() => void api.action.setBadgeText({ text: "" }), 1600);
  } catch {
    /* No badge support. */
  }
}
async function showManager(windowId: number) {
  const manager = (await windowTabs(windowId)).find(isHome);
  if (manager?.id !== undefined) await api.tabs.update(manager.id, { active: true });
  else await api.tabs.create({ windowId, url: home });
}
// Keyboard shortcuts (chrome://extensions/shortcuts): search, switch back, save the current
// tab as a resource of its workspace, close the current workspace.
async function command(name: string) {
  const win = await api.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null);
  if (!win?.id || win.incognito) return;
  const windowId = win.id;
  // The manager page reacts to this signal: focus the search, or open the new-space dialog.
  if (name === "search" || name === "new-space") {
    await api.storage.session
      .set({ uiCommand: { name, time: Date.now(), windowId } })
      .catch(() => {});
    await showManager(windowId);
    return;
  }
  if (name === "switch-recent") {
    const alive = (await api.windows.getAll({ windowTypes: ["normal"] })).map((w) => w.id);
    const back = recent.find((id) => id !== windowId && alive.includes(id));
    if (back !== undefined) await api.windows.update(back, { focused: true });
    return;
  }
  const tabs = await windowTabs(windowId);
  const markers = tabs.filter(anchored);
  const id = markers.length === 1 ? urlOf(markers[0]).slice(home.length + 1) : null;
  const spaces = await getSpaces();
  const space = id ? spaces.find((s) => s.id === id) : undefined;
  if (name === "close-space") {
    if (!space || (await bindings(space.id)).length !== 1) return flash("?");
    await captureNow(windowId);
    closing(windowId);
    await api.windows.remove(windowId);
    return;
  }
  // ⌥W: the quick panel over the page (save or move the tab, add a task, suspend tabs).
  if (name === "save-tab") {
    const active = tabs.find((x) => x.active);
    if (active?.id === undefined || !toEntry(active)) return flash("?");
    return openQuick(windowId, active.id, "save");
  }
  if (name === "save-page") {
    const active = tabs.find((x) => x.active);
    if (active?.id === undefined || !isSavable(active.url)) return flash("?");
    return void quickSave(active.id, "default");
  }
  if (name === "quick-task") {
    const active = tabs.find((x) => x.active);
    if (active?.id === undefined || !toEntry(active)) return flash("?");
    return openQuick(windowId, active.id, "task");
  }
}
// The quick panel opens as the toolbar button's popup, over the page. Where a browser refuses to
// open a popup from a shortcut, it opens in a small window instead. The button goes back to
// showing the manager tab right after.
async function openQuick(windowId: number, tabId: number, mode: "save" | "task") {
  const url = "quick.html?tab=" + tabId + "&mode=" + mode;
  try {
    if (!api.action?.openPopup || quickInWindow) throw Error("no popup");
    await api.action.setPopup({ popup: url });
    await api.action.openPopup({ windowId });
  } catch {
    const w = await api.windows.get(windowId).catch(() => null);
    const width = 400,
      height = 560;
    const base = { type: "popup" as const, url, width, height, focused: true };
    // Near the top right of the window; where that is off screen Chrome refuses the bounds,
    // so it then opens where the browser chooses.
    const near =
      w?.left !== undefined && w.width !== undefined && w.top !== undefined
        ? { left: Math.max(0, w.left + w.width - width - 24), top: w.top + 72 }
        : {};
    await api.windows.create({ ...base, ...near }).catch(() => api.windows.create(base));
  } finally {
    await api.action?.setPopup({ popup: "" }).catch(() => undefined);
  }
}
/** The end-to-end tests run headless, where popups cannot open. */
let quickInWindow = false;
// Add a page to a workspace's resources, in the given section or the first one (made if there
// is none). A page already saved anywhere in the workspace is not added twice.
function keepResource(space: Space, tab: Tab, sectionId?: string): boolean {
  const sections = space.resources?.length
    ? space.resources
    : [{ id: model.uid(), title: t("resourcesDefault"), items: [] }];
  if (sections.some((sec) => sec.items.some((r) => r.url === tab.url))) return false;
  const target = sections.find((x) => x.id === sectionId) ?? sections[0];
  target.items.push({ id: model.uid(), url: tab.url, title: tab.title });
  model.applyContent(space, { resources: sections });
  return true;
}
api.commands?.onCommand.addListener((name) => {
  serial(() => command(name)).catch(reportSaveError);
});
// Tab suspender: tabs left unused for the chosen time are discarded (they stay in the strip
// and reload when selected). Selected, pinned, audible and Tabfolio's own tabs are kept.
// With a limit, at most that many pages stay loaded: the least recently used go first. Sites in
// the "never suspend" list are always kept.
async function suspendIdle() {
  const { suspendAfter, suspendLimit, neverSuspend } = await getSettings();
  if (!suspendAfter && !suspendLimit) return;
  const loaded = (await api.tabs.query({ discarded: false })).filter(
    (x) => !x.incognito && x.id !== undefined && !isHome(x) && !isPending(x) && !!toEntry(x),
  );
  const keep = (x: BrowserTab) =>
    x.active || x.pinned || !!x.audible || onSites(urlOf(x), neverSuspend ?? []);
  const drop = new Set<number>();
  if (suspendAfter) {
    const before = Date.now() - suspendAfter * 60000;
    for (const x of loaded)
      if (!keep(x) && (x.lastAccessed ?? Date.now()) <= before) drop.add(x.id!);
  }
  const rest = loaded.filter((x) => !drop.has(x.id!));
  for (const x of overLimit(rest, suspendLimit ?? 0, keep)) drop.add(x.id!);
  for (const id of drop) await api.tabs.discard(id).catch(() => undefined);
}
// A new or selected tab can take the count over the limit: check soon after, once.
let limitTimer: ReturnType<typeof setTimeout> | undefined;
function checkLimitSoon() {
  clearTimeout(limitTimer);
  limitTimer = setTimeout(() => {
    void getSettings().then((s) => (s.suspendLimit ? suspendIdle() : undefined));
  }, 3000);
}
api.tabs.onCreated.addListener(checkLimitSoon);
api.tabs.onActivated.addListener(checkLimitSoon);
api.alarms?.create("suspend", { periodInMinutes: 1 });
api.alarms?.onAlarm.addListener((a) => {
  if (a.name === "suspend") void suspendIdle();
  if (a.name === "backup" || a.name === "backup-check") void backupNow(false).catch(() => {});
  if (a.name === "backup-check") void refreshTitles();
  if (a.name === "agent" || a.name === "backup-check") void agentPoll();
  if (a.name === "backup-check") void agentConnect();
});

// Automatic backups (src/backup.ts), kept outside the browser profile so that removing the
// extension, a damaged profile or a lost storage never takes the tabs with it. The files are
// written by the Tabfolio helper, a native messaging host (native/tabfolio_backup.py), in the
// background: no download, dialog or notification. Without the helper nothing is written and
// the settings say how to install it. A change schedules a write within a minute; switching
// tabs or a page renaming itself is not a change. Nothing is written while the library is
// empty, so a reinstalled, empty Tabfolio cannot overwrite the last good backup.
const HELPER = "com.tabfolio.backup";
interface HelperReply {
  ok: boolean;
  dir?: string;
  error?: string;
}
async function helper(message: object): Promise<HelperReply> {
  if (!api.runtime.sendNativeMessage) throw Error(t("backupNoHelper"));
  let reply: HelperReply | undefined;
  try {
    reply = (await api.runtime.sendNativeMessage(HELPER, message)) as HelperReply | undefined;
  } catch (e) {
    const why = (e as Error)?.message || String(e);
    // "Specified native messaging host not found.": the helper is not installed. Anything else
    // (forbidden, exited) is shown as the browser gives it.
    if (/not found/i.test(why))
      throw Object.assign(Error(t("backupNoHelper")), { missing: true, cause: e });
    throw Error(t("backupHelperFailed", [why]), { cause: e });
  }
  if (!reply?.ok) throw Error(reply?.error || t("backupNoHelper"));
  return reply;
}
function backupSoon() {
  if (!api.alarms) return;
  void api.alarms.get("backup").then(async (a) => {
    if (a) return;
    const last = (await api.storage.local.get("backup")).backup as BackupState | undefined;
    const wait = last?.tried ? last.tried + BACKUP_GAP - Date.now() : 0;
    void api.alarms.create("backup", { delayInMinutes: Math.max(0.5, wait / 60000) });
  });
}
void api.alarms?.get("backup-check").then((a) => {
  if (!a) void api.alarms.create("backup-check", { periodInMinutes: 30 });
});
api.storage.onChanged.addListener((changes, area) => {
  if (
    area === "local" &&
    (changes.spaces || changes.sections || changes.templates || changes.tasks)
  )
    backupSoon();
});

// --- Agent inbox (native/tabfolio_agent.py) ------------------------------------------------------
// A local script can ask for a few fixed actions through the helper's agent inbox, which is off
// until its folder exists. While it is on, Tabfolio looks every 30 seconds; whether it is on is
// checked when the service worker starts (at most every half hour) and with the half-hourly backup
// check. Two actions exist: list the windows (workspace and groups, never page addresses), and
// gather web pages into a named tab group in one window. Nothing else can be asked this way.
type AgentCommand = { id: string; op: string } & Record<string, unknown>;
type AgentResult = { id: string; ok: boolean; value?: unknown; error?: string };
const AGENT_CHECK_GAP = 30 * 60000;
let agentBusy = false;
async function agentPoll(): Promise<AgentResult[]> {
  if (agentBusy || agentPort || !api.runtime.sendNativeMessage) return [];
  agentBusy = true;
  try {
    await api.storage.local.set({ agentChecked: Date.now() });
    const r = (await helper({ op: "agent-take" })) as HelperReply & {
      enabled?: boolean;
      commands?: AgentCommand[];
    };
    await api.storage.local.set({ agentOn: !!r.enabled });
    if (!r.enabled) {
      await api.alarms?.clear("agent");
      return [];
    }
    if (api.alarms && !(await api.alarms.get("agent")))
      void api.alarms.create("agent", { periodInMinutes: 0.5 });
    const results: AgentResult[] = [];
    for (const c of r.commands ?? [])
      results.push(
        await serial(() => agentRun(c)).then(
          (value): AgentResult => ({ id: c.id, ok: true, value }),
          (e: Error): AgentResult => ({ id: c.id, ok: false, error: e.message }),
        ),
      );
    if (results.length) await helper({ op: "agent-done", results });
    return results;
  } catch (e) {
    // No helper: stop looking until the next check. Any other failure: the next poll retries.
    if ((e as { missing?: boolean }).missing) await api.alarms?.clear("agent");
    return [];
  } finally {
    agentBusy = false;
  }
}
// A long-lived connection to the helper delivers agent commands within a quarter of a second
// (the inbox poll above is the fallback for browsers without one). It also keeps the service
// worker awake while it is open. Setting agentListen (default on) turns it off; without the
// helper it is tried again with the half-hourly check.
let agentPort: chrome.runtime.Port | null = null;
async function agentConnect() {
  if (agentPort || !api.runtime.connectNative) return;
  if (!(await getSettings()).agentListen) return;
  let port: chrome.runtime.Port;
  try {
    port = api.runtime.connectNative(HELPER);
  } catch {
    return;
  }
  agentPort = port;
  port.onMessage.addListener(
    (msg: { op?: string; enabled?: boolean; commands?: AgentCommand[] }) => {
      if (msg.op !== "commands") return;
      void api.storage.local.set({ agentOn: !!msg.enabled });
      const commands = msg.commands ?? [];
      if (!commands.length) return;
      void (async () => {
        const results: AgentResult[] = [];
        for (const c of commands)
          results.push(
            await serial(() => agentRun(c)).then(
              (value): AgentResult => ({ id: c.id, ok: true, value }),
              (e: Error): AgentResult => ({ id: c.id, ok: false, error: e.message }),
            ),
          );
        try {
          port.postMessage({ op: "agent-done", results });
        } catch {
          /* The connection closed: the commands stay in taken/ and the caller times out. */
        }
      })();
    },
  );
  port.onDisconnect.addListener(() => {
    void api.runtime.lastError;
    if (agentPort === port) agentPort = null;
  });
  port.postMessage({ op: "agent-listen" });
}
void agentConnect();
api.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.settings) return;
  if ((changes.settings.newValue as Partial<Settings> | undefined)?.agentListen === false) {
    agentPort?.disconnect();
    agentPort = null;
  } else void agentConnect();
});

// At start: look now when the inbox was on (a reload or update may have dropped the alarm), or
// when it was last checked more than half an hour ago.
void Promise.all([
  api.storage.local.get(["agentChecked", "agentOn"]),
  api.alarms?.get("agent"),
]).then(([{ agentChecked, agentOn }, alarm]) => {
  if ((agentOn && !alarm) || !(Number(agentChecked) > Date.now() - AGENT_CHECK_GAP))
    void agentPoll();
});
async function agentRun(c: AgentCommand): Promise<unknown> {
  const op = AGENT_OPS[c.op];
  if (!op) throw Error("unknown op: " + String(c.op).slice(0, 40));
  return op(c);
}
// What a local agent may ask for. Each takes the command object and returns plain JSON.
const AGENT_OPS: Record<string, (c: AgentCommand) => Promise<unknown>> = {
  windows: () => agentWindows(),
  group: (c) => agentGroup(c),
  workspaces: () => agentWorkspaces(),
  tabs: (c) => agentTabs(c),
  focus: (c) => agentFocus(c),
  open: (c) => agentOpen(c),
  move: (c) => agentMove(c),
  close: async (c) => {
    const tabs = await agentTabList(c);
    await api.tabs.remove(tabs.map((x) => x.id!));
    return { closed: tabs.length };
  },
  pin: (c) => agentEach(c, (id) => api.tabs.update(id, { pinned: c.pinned !== false })),
  mute: (c) => agentEach(c, (id) => api.tabs.update(id, { muted: c.muted !== false })),
  reload: (c) => agentEach(c, (id) => api.tabs.reload(id)),
  discard: (c) =>
    agentEach(c, async (id, tab) => {
      if (!tab.active && !tab.discarded) await api.tabs.discard(id);
    }),
  "group-tabs": (c) => agentGroupTabs(c),
  ungroup: async (c) => {
    const tabs = await agentTabList(c);
    await api.tabs.ungroup(tabs.map((x) => x.id!) as [number, ...number[]]);
    return { ungrouped: tabs.length };
  },
  "group-edit": (c) => agentGroupEdit(c),
  // Pages as files: format html (one file, everything inside), pdf (as on screen) or both. Tabs
  // stay where they are unless activate=true (pages in the background may miss lazy content).
  save: async (c) => {
    const formats =
      c.format === undefined ? (["html", "pdf"] as SaveFormat[]) : parseFormats(c.format);
    if (readsPage(formats) && !(await hasPageAccess(api)))
      throw Error("Tabfolio may not read pages yet: save one page as HTML from Tabfolio first");
    const tabs = await agentSaveTabs(c);
    if (!tabs.length) throw Error("no web pages to save");
    const saved = [];
    for (const x of tabs)
      saved.push(
        await savePageOf(x.id!, {
          formats,
          activate: c.activate === true,
          lazy: c.lazy === undefined ? undefined : c.lazy !== false,
          paper: typeof c.paper === "string" ? (c.paper as Paper) : undefined,
        }).catch((e: Error) => ({ tabId: x.id, title: x.title ?? "", error: e.message })),
      );
    return { saved };
  },
  // The readable text of an open page as Markdown, answered at once (nothing is written).
  read: async (c) => {
    const [x] = await agentTabList(c);
    if (!x || x.incognito || isHome(x) || !isSavable(x.url)) throw Error("tab: a web page");
    if (!(await hasPageAccess(api)))
      throw Error("Tabfolio may not read pages yet: save one page as HTML from Tabfolio first");
    if (x.discarded) await api.tabs.reload(x.id!);
    const text = await pageText(api, x.id!, { formats: ["md"], selection: c.selection === true });
    const max = 400000;
    return {
      tabId: x.id,
      title: text.title,
      url: text.url,
      markdown: text.markdown.slice(0, max),
      truncated: text.markdown.length > max,
    };
  },
  sort: async (c) => {
    const how = c.how ?? "domain";
    if (how !== "alpha" && how !== "domain" && how !== "dedupe")
      throw Error("how: alpha, domain or dedupe");
    return agentDo({ op: "arrange", id: (await agentSpace(c)).id, how });
  },
  "workspace-open": async (c) => {
    const space = await agentSpace(c);
    return agentDo({
      op: "restore",
      id: space.id,
      time: latestTabs(space).time,
      eager: c.eager === true,
    });
  },
  "workspace-close": async (c) => agentDo({ op: "closeWindow", id: (await agentSpace(c)).id }),
  "workspace-suspend": async (c) => agentDo({ op: "suspend", id: (await agentSpace(c)).id }),
  "workspace-save": async (c) => {
    const name = typeof c.name === "string" ? c.name.trim() : "";
    if (!name || name.length > 80) throw Error("name: 1 to 80 characters");
    return agentDo({ op: "create", name, windowId: await agentWindow(c) });
  },
  merge: async (c) => {
    const from = agentNumbers(c.from, "from");
    return agentDo({ op: "merge", from, into: await agentWindow(c) });
  },
  split: async (c) => {
    const tabs = await agentTabList(c);
    const windowId = tabs[0].windowId;
    if (tabs.some((x) => x.windowId !== windowId)) throw Error("tabs: all from one window");
    return agentDo({
      op: "split",
      windowId,
      tabIds: tabs.map((x) => x.id!),
      beside: c.beside !== false,
    });
  },
};
// Save one tab into Downloads/Tabfolio/<workspace>/<group>/ and list it in Settings. Without
// access to all sites, a page opened from its own menu (right click, shortcut) is still saved
// with what the page itself may read (`partial`).
async function savePageOf(tabId: number, o: SaveOptions, partial = false): Promise<SavedPage> {
  const tab = await api.tabs.get(tabId);
  if (tab.incognito || isHome(tab)) throw Error(t("errNoPage"));
  const s = await getSettings();
  const folders: string[] = [];
  if (s.saveFolders) {
    const id = workspaceIdOf(await api.tabs.query({ windowId: tab.windowId }));
    const space = (await getSpaces()).find((x) => x.id === id);
    if (space) folders.push(space.name);
    if ((tab.groupId ?? -1) >= 0 && api.tabGroups) {
      const g = await api.tabGroups.get(tab.groupId!).catch(() => null);
      if (g?.title) folders.push(g.title);
    }
  }
  if (!partial && readsPage(o.formats) && !(await hasPageAccess(api)))
    throw Error(t("saveNoAccess"));
  const saved = await savePage(
    api,
    tabId,
    { paper: s.savePaper, lazy: s.saveScroll, ...withoutUndefined(o), formats: o.formats },
    folders,
    o.selection ? t("saveSelectionSuffix") : "",
  );
  await recordSaved(saved, o.selection === true).catch(() => undefined);
  return saved;
}
function withoutUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}
async function recordSaved(p: SavedPage, selection: boolean) {
  const list = ((await api.storage.local.get("savedPages")).savedPages as SavedRecord[]) ?? [];
  const entry: SavedRecord = {
    time: Date.now(),
    title: p.title,
    url: p.url,
    files: p.files,
    downloads: p.downloads,
  };
  if (selection) entry.selection = true;
  await api.storage.local.set({ savedPages: [entry, ...list].slice(0, SAVED_LIMIT) });
}

// The page's right-click menu and the save shortcut: the page in view, saved where it is, with
// progress on the toolbar button ("…", then "✓" or "!" with the reason in its tooltip).
const MENU_FORMATS: Record<string, SaveFormat[] | "default"> = {
  "tf-save-default": "default",
  "tf-save-html": ["html"],
  "tf-save-pdf": ["pdf"],
  "tf-save-png": ["png"],
  "tf-save-md": ["md"],
  "tf-sel-html": ["html"],
  "tf-sel-md": ["md"],
  "tf-sel-default": "default",
};
async function buildMenus() {
  const menus = api.contextMenus;
  if (!menus) return;
  await menus.removeAll();
  const pages = ["http://*/*", "https://*/*"];
  const add = (p: chrome.contextMenus.CreateProperties) =>
    menus.create({ documentUrlPatterns: pages, ...p }, () => void api.runtime.lastError);
  add({ id: "tf-save", title: t("menuSavePage"), contexts: ["page", "frame"] });
  for (const id of ["default", "html", "pdf", "png", "md"])
    add({
      id: "tf-save-" + id,
      parentId: "tf-save",
      title: t("menuSave_" + id),
      contexts: ["page", "frame"],
    });
  add({ id: "tf-sel", title: t("menuSaveSelection"), contexts: ["selection"] });
  for (const id of ["html", "md"])
    add({
      id: "tf-sel-" + id,
      parentId: "tf-sel",
      title: t("menuSel_" + id),
      contexts: ["selection"],
    });
  add({ id: "tf-sel-sep", parentId: "tf-sel", type: "separator", contexts: ["selection"] });
  add({
    id: "tf-sel-default",
    parentId: "tf-sel",
    title: t("menuSave_default"),
    contexts: ["selection"],
  });
}
api.contextMenus?.onClicked.addListener((info, tab) => {
  const f = MENU_FORMATS[String(info.menuItemId)];
  if (!f || tab?.id === undefined) return;
  const selection = String(info.menuItemId).startsWith("tf-sel-") && f !== "default";
  void quickSave(tab.id, f, selection ? { selection, frameId: info.frameId } : {});
});
async function quickSave(
  tabId: number,
  f: SaveFormat[] | "default",
  extra: Partial<SaveOptions> = {},
) {
  const formats = f === "default" ? (await getSettings()).saveFormats : f;
  const mark = (text: string, title = "") => {
    void api.action?.setBadgeText({ tabId, text }).catch(() => {});
    void api.action?.setTitle({ tabId, title }).catch(() => {});
  };
  mark("…", t("menuSavePage") + "…");
  try {
    const saved = await savePageOf(tabId, { formats, ...extra }, true);
    const note = saved.failed ? t("saveMissing", [String(saved.failed)]) : "";
    mark("✓", [t("savedDone") + ": " + saved.files.join(", "), note].filter(Boolean).join("\n"));
  } catch (e) {
    mark("!", (e as Error).message);
  }
  setTimeout(() => {
    void api.action?.setTitle({ tabId, title: "" }).catch(() => {});
    void api.tabs.get(tabId).then(badge, () => {});
  }, 5000);
}
// The web tabs an agent's save names: tabs by id, a tab group by title, or a workspace's window.
async function agentSaveTabs(c: AgentCommand): Promise<BrowserTab[]> {
  if (c.tabs !== undefined || c.tab !== undefined) return agentTabList(c);
  let windowId: number | undefined;
  if (typeof c.workspace === "string" || c.window !== undefined) windowId = await agentWindow(c);
  const tabs = (await api.tabs.query(windowId === undefined ? {} : { windowId })).filter(
    (x) => !x.incognito && !isHome(x) && isSavable(x.url),
  );
  if (typeof c.group === "string") {
    const title = c.group.trim().toLowerCase();
    const groups = (await api.tabGroups.query(windowId === undefined ? {} : { windowId })).filter(
      (g) => (g.title ?? "").trim().toLowerCase() === title,
    );
    if (groups.length !== 1)
      throw Error((groups.length ? "several groups are named " : "no group named ") + c.group);
    return tabs.filter((x) => x.groupId === groups[0].id);
  }
  if (windowId === undefined) throw Error("tabs, group or workspace: which pages to save");
  return tabs;
}
// Workspace actions run as the manager page would ask for them, without a sender page.
const agentDo = (m: Request) => handle(m, {}, true);
function agentNumbers(value: unknown, name: string, max = 500): number[] {
  const list = Array.isArray(value) ? value : value === undefined ? [] : [value];
  if (!list.length || list.length > max || !list.every((n) => Number.isInteger(n)))
    throw Error(name + ": 1 to " + max + " ids");
  return list as number[];
}
async function agentSpace(c: AgentCommand): Promise<Space> {
  const spaces = await getSpaces();
  const want = typeof c.workspace === "string" ? c.workspace.trim().toLowerCase() : "";
  const found = spaces.filter((s) => s.id === c.workspace || s.name.trim().toLowerCase() === want);
  if (found.length !== 1)
    throw Error(
      (found.length ? "several workspaces are named " : "no workspace named ") +
        String(c.workspace),
    );
  return found[0];
}
// The tabs a command names by id: web pages of normal windows, never Tabfolio's own tabs.
async function agentTabList(c: AgentCommand): Promise<BrowserTab[]> {
  const ids = agentNumbers(c.tabs ?? c.tab, "tabs");
  const tabs = await Promise.all(ids.map((id) => api.tabs.get(id).catch(() => null)));
  return tabs.map((x, i) => {
    if (!x || x.incognito) throw Error("no such tab: " + ids[i]);
    if (isHome(x)) throw Error("tab " + ids[i] + " is Tabfolio's own tab");
    return x;
  });
}
async function agentEach(
  c: AgentCommand,
  fn: (id: number, tab: BrowserTab) => Promise<unknown>,
): Promise<{ done: number }> {
  const tabs = await agentTabList(c);
  for (const x of tabs) await fn(x.id!, x);
  return { done: tabs.length };
}
async function agentWorkspaces() {
  const spaces = await getSpaces();
  const out = [];
  for (const s of spaces)
    out.push({
      id: s.id,
      name: s.name,
      section: s.section ?? null,
      archived: !!s.archived,
      windows: await bindings(s.id),
      tabs: latestTabs(s).tabs.length,
    });
  return out;
}
async function agentTabs(c: AgentCommand) {
  const spaces = await getSpaces();
  let windows = (await api.windows.getAll({ populate: true, windowTypes: ["normal"] })).filter(
    (w) => !w.incognito,
  );
  if (c.window !== undefined || c.workspace !== undefined) {
    const id = await agentWindow(c);
    windows = windows.filter((w) => w.id === id);
  }
  const groups = api.tabGroups ? await api.tabGroups.query({}).catch(() => []) : [];
  const query = typeof c.query === "string" ? c.query.toLowerCase() : "";
  const out = [];
  for (const w of windows) {
    const tabs = w.tabs ?? [];
    const id = workspaceIdOf(tabs);
    const workspace = spaces.find((s) => s.id === id)?.name ?? null;
    for (const x of tabs) {
      if (isHome(x)) continue;
      const pending = urlOf(x).startsWith(lazyBase);
      const url = realURL(x, lazyBase);
      const title = x.title ?? "";
      if (query && !(title + " " + url).toLowerCase().includes(query)) continue;
      out.push({
        id: x.id,
        window: w.id,
        workspace,
        index: x.index,
        title,
        url,
        active: x.active,
        pinned: x.pinned,
        group: groups.find((g) => g.id === x.groupId)?.title ?? null,
        pending,
        discarded: !!x.discarded,
        audible: !!x.audible,
      });
    }
  }
  return out;
}
async function agentFocus(c: AgentCommand) {
  if (c.tab !== undefined) {
    const [x] = await agentTabList({ ...c, tabs: [c.tab] });
    await api.tabs.update(x.id!, { active: true });
    await api.windows.update(x.windowId, { focused: true });
    return { tab: x.id, window: x.windowId };
  }
  const windowId = await agentWindow(c);
  await api.windows.update(windowId, { focused: true });
  return { window: windowId };
}
function agentPages(c: AgentCommand) {
  const pages = Array.isArray(c.urls) ? c.urls : typeof c.url === "string" ? [c.url] : [];
  if (!pages.length || pages.length > 100) throw Error("urls: 1 to 100 web pages");
  return pages.map((u) => {
    if (!model.webURL(u)) throw Error("not a web page: " + String(u).slice(0, 200));
    return u;
  });
}
async function agentOpen(c: AgentCommand) {
  const pages = agentPages(c);
  // Pending tabs load only when selected; the first page loads when it is made active.
  const url = (u: string, i: number) =>
    c.pending === true && !(i === 0 && c.active === true)
      ? model.lazyURL(lazyBase, { url: u, title: new URL(u).hostname })
      : u;
  const ids: number[] = [];
  let windowId: number;
  if (c.newWindow === true) {
    const w = await api.windows.create({ url: url(pages[0], 0), focused: c.active === true });
    if (w?.id === undefined) throw Error("the window could not be opened");
    windowId = w.id;
    ids.push(w.tabs![0].id!);
  } else windowId = await agentWindow(c);
  for (const [i, u] of pages.entries()) {
    if (c.newWindow === true && i === 0) continue;
    const tab = await api.tabs.create({
      windowId,
      url: url(u, i),
      active: i === 0 && c.active === true,
    });
    ids.push(tab.id!);
  }
  return { window: windowId, tabs: ids };
}
async function agentMove(c: AgentCommand) {
  const tabs = await agentTabList(c);
  const ids = tabs.map((x) => x.id!) as [number, ...number[]];
  const to = (c.to ?? {}) as { window?: unknown; workspace?: unknown; newWindow?: unknown };
  const index = Number.isInteger(c.index) ? (c.index as number) : -1;
  if (to.newWindow === true) {
    const w = await api.windows.create({ tabId: ids[0] });
    if (w?.id === undefined) throw Error("the window could not be opened");
    if (ids.length > 1) await api.tabs.move(ids.slice(1), { windowId: w.id, index: -1 });
    return { window: w.id, moved: ids.length };
  }
  if (to.workspace !== undefined) {
    const space = await agentSpace({ ...c, workspace: to.workspace });
    const open = await bindings(space.id);
    // A closed workspace gets the pages in its saved layout; the tabs close here.
    if (!open.length) {
      await agentDo({ op: "moveTab", from: ids.map((tabId) => ({ tabId })), to: { id: space.id } });
      return { workspace: space.name, moved: ids.length, saved: true };
    }
    await api.tabs.move(ids, { windowId: open[0], index });
    return { window: open[0], moved: ids.length };
  }
  if (typeof to.window !== "number")
    throw Error("to: {window: id}, {workspace: name} or {newWindow: true}");
  const windowId = await agentWindow({ ...c, window: to.window, workspace: undefined });
  await api.tabs.move(ids, { windowId, index });
  await keepGroups(tabs, windowId);
  return { window: windowId, moved: ids.length };
}
/** Moving several tabs of one group splits it: the browser keeps only some of them in the
 *  group. Put the moved tabs back together, in their old group (same window) or a new one with
 *  its title and colour (another window). */
async function keepGroups(tabs: chrome.tabs.Tab[], windowId: number) {
  if (!api.tabGroups) return;
  const byGroup = new Map<number, number[]>();
  for (const t of tabs)
    if (t.groupId !== undefined && t.groupId >= 0)
      byGroup.set(t.groupId, [...(byGroup.get(t.groupId) ?? []), t.id!]);
  for (const [groupId, tabIds] of byGroup) {
    const ids = tabIds as [number, ...number[]];
    const old = await api.tabGroups.get(groupId).catch(() => undefined);
    if (old && old.windowId === windowId) {
      await api.tabs.group({ groupId, tabIds: ids });
    } else {
      const g = await api.tabs.group({ tabIds: ids, createProperties: { windowId } });
      if (old) await api.tabGroups.update(g, { title: old.title, color: old.color });
    }
  }
}
function agentColor(c: AgentCommand) {
  if (c.color !== undefined && !model.GROUP_COLORS.includes(c.color as model.GroupColor))
    throw Error("colour: one of " + model.GROUP_COLORS.join(", "));
  return c.color as model.GroupColor | undefined;
}
async function agentGroupTabs(c: AgentCommand) {
  if (!api.tabGroups) throw Error("this browser has no tab groups");
  const title = typeof c.title === "string" ? c.title.trim().slice(0, 80) : "";
  const color = agentColor(c);
  const tabs = await agentTabList(c);
  const windowId = tabs[0].windowId;
  const groupId = await api.tabs.group({
    tabIds: tabs.map((x) => x.id!) as [number, ...number[]],
    createProperties: { windowId },
  });
  await api.tabGroups.update(groupId, {
    ...(title ? { title } : {}),
    ...(color ? { color } : {}),
    collapsed: c.collapsed === true,
  });
  return { window: windowId, group: groupId, title, tabs: tabs.length };
}
async function agentGroupEdit(c: AgentCommand) {
  if (!api.tabGroups) throw Error("this browser has no tab groups");
  const windowId = await agentWindow(c);
  const title = typeof c.title === "string" ? c.title.trim().toLowerCase() : "";
  const group = (await windowGroups(windowId)).find(
    (g) => (g.title ?? "").trim().toLowerCase() === title,
  );
  if (!group) throw Error("no group titled " + String(c.title) + " in that window");
  const color = agentColor(c);
  await api.tabGroups.update(group.id, {
    ...(typeof c.newTitle === "string" ? { title: c.newTitle.trim().slice(0, 80) } : {}),
    ...(color ? { color } : {}),
    ...(typeof c.collapsed === "boolean" ? { collapsed: c.collapsed } : {}),
  });
  return { window: windowId, group: group.id };
}
const workspaceIdOf = (tabs: BrowserTab[]) => {
  const anchor = tabs.find(anchored);
  return anchor ? urlOf(anchor).slice(home.length + 1) : undefined;
};
async function agentWindows() {
  const spaces = await getSpaces();
  const windows = await api.windows.getAll({ populate: true, windowTypes: ["normal"] });
  const groups = api.tabGroups ? await api.tabGroups.query({}).catch(() => []) : [];
  return windows
    .filter((w) => !w.incognito)
    .map((w) => {
      const tabs = w.tabs ?? [];
      const id = workspaceIdOf(tabs);
      return {
        window: w.id,
        focused: w.focused,
        workspace: spaces.find((s) => s.id === id)?.name ?? null,
        tabs: tabs.length,
        groups: groups
          .filter((g) => g.windowId === w.id)
          .map((g) => ({
            title: g.title ?? "",
            color: g.color,
            collapsed: g.collapsed,
            tabs: tabs.filter((t) => t.groupId === g.id).length,
          })),
      };
    });
}
async function agentWindow(c: AgentCommand): Promise<number> {
  if (typeof c.workspace === "string") {
    const name = c.workspace.trim().toLowerCase();
    const found = (await getSpaces()).filter((s) => s.name.trim().toLowerCase() === name);
    if (found.length !== 1)
      throw Error(
        (found.length ? "several workspaces are named " : "no workspace named ") + c.workspace,
      );
    const open = await bindings(found[0].id);
    if (open.length !== 1)
      throw Error(
        open.length ? "the workspace is open in several windows" : "the workspace is not open",
      );
    return open[0];
  }
  const w =
    typeof c.window === "number"
      ? await api.windows.get(c.window).catch(() => null)
      : await api.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null);
  if (w?.id === undefined || w.type !== "normal" || w.incognito) throw Error("no such window");
  return w.id;
}
async function agentGroup(c: AgentCommand) {
  if (!api.tabGroups) throw Error("this browser has no tab groups");
  const title = typeof c.title === "string" ? c.title.trim() : "";
  if (!title || title.length > 80) throw Error("title: 1 to 80 characters");
  if (c.color !== undefined && !model.GROUP_COLORS.includes(c.color as model.GroupColor))
    throw Error("colour: one of " + model.GROUP_COLORS.join(", "));
  const pages = Array.isArray(c.tabs) ? (c.tabs as unknown[]) : [];
  if (!pages.length || pages.length > 50) throw Error("tabs: 1 to 50 pages");
  const want = pages.map((p) => {
    const x = (typeof p === "string" ? { url: p } : p) as { url?: unknown; title?: unknown } | null;
    if (!model.webURL(x?.url)) throw Error("not a web page: " + String(x?.url).slice(0, 200));
    return { url: x.url, title: typeof x.title === "string" ? x.title.slice(0, 200) : "" };
  });
  const collapsed = c.collapsed !== false;
  const windowId = await agentWindow(c);
  // The group with this title, else the first group with one of the titles to reuse.
  const names = [title, ...(Array.isArray(c.reuse) ? c.reuse : [])]
    .filter((s): s is string => typeof s === "string")
    .map((s) => s.trim().toLowerCase());
  const groups = await windowGroups(windowId);
  const group = names
    .map((n) => groups.find((g) => (g.title ?? "").trim().toLowerCase() === n))
    .find((g) => g);
  const tabs = await windowTabs(windowId);
  const key = (u: string) => u.split("#")[0].replace(/\/$/, "");
  const real = (t: BrowserTab) => key(model.realURL(t, lazyBase));
  const present = new Set(group ? tabs.filter((t) => t.groupId === group.id).map(real) : []);
  const add: number[] = [];
  let kept = 0,
    adopted = 0,
    opened = 0;
  for (const p of want) {
    const k = key(p.url);
    if (present.has(k)) {
      kept++;
      continue;
    }
    present.add(k);
    // A page already open in this window and in no group joins the group instead of opening twice.
    const loose = tabs.find(
      (t) =>
        t.id !== undefined &&
        !t.pinned &&
        (t.groupId ?? -1) < 0 &&
        real(t) === k &&
        !add.includes(t.id),
    );
    if (loose?.id !== undefined) {
      add.push(loose.id);
      adopted++;
      continue;
    }
    // Folded groups get pending tabs, which load only when selected.
    const url = collapsed
      ? model.lazyURL(lazyBase, { url: p.url, title: p.title || new URL(p.url).hostname })
      : p.url;
    const tab = await api.tabs.create({ windowId, url, active: false });
    if (tab.id !== undefined) add.push(tab.id);
    opened++;
  }
  let groupId = group?.id;
  if (add.length)
    groupId = await api.tabs.group(
      group
        ? { groupId: group.id, tabIds: add as [number, ...number[]] }
        : { createProperties: { windowId }, tabIds: add as [number, ...number[]] },
    );
  if (groupId === undefined) throw Error("no tab could be grouped");
  await api.tabGroups.update(groupId, {
    title,
    collapsed,
    ...(c.color ? { color: c.color as model.GroupColor } : {}),
  });
  return {
    window: windowId,
    title,
    ...(group && (group.title ?? "") !== title ? { renamedFrom: group.title ?? "" } : {}),
    kept,
    adopted,
    opened,
  };
}

// Windows that hold no workspace, with their pages. A window holding a workspace's manager tab
// is already in that workspace's saved layout.
async function unsavedWindows(spaces: Space[]): Promise<{ tabs: Tab[] }[]> {
  const ids = new Set(spaces.map((s) => s.id));
  const all = await api.windows.getAll({ populate: true, windowTypes: ["normal"] });
  return all.flatMap((w) => {
    const tabs = w.tabs || [];
    if (w.incognito || tabs.some((x) => anchored(x) && ids.has(urlOf(x).split("#")[1]))) return [];
    const pages = tabs.map(toEntry).filter((x): x is Tab => !!x);
    return pages.length ? [{ tabs: pages }] : [];
  });
}
async function digest(text: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
let backups: Promise<unknown> = Promise.resolve();
/** Write the backup if anything changed (always when `force`); null when there is nothing to keep. */
function backupNow(force: boolean): Promise<BackupState | null> {
  const run = backups.then(async () => {
    if (!force && !(await getSettings()).backup) return null;
    const data = await api.storage.local.get([
      "spaces",
      "sections",
      "templates",
      "tasks",
      "backup",
    ]);
    const spaces = (data.spaces as Space[] | undefined) || [];
    if (!spaces.length) return null;
    const content: BackupContent = {
      spaces,
      sections: readSections(data.sections),
      templates: readTemplates(data.templates),
      tasks: readTasks(data.tasks),
      windows: await unsavedWindows(spaces),
      open: await openIds(),
    };
    const last = data.backup as BackupState | undefined;
    const hash = await digest(backupKey(content));
    // Unchanged: nothing to do. A failed attempt on the same content waits before trying again.
    // A missing helper is looked for again at the next change or check: installing it needs no
    // reload.
    const wait = last?.missing ? BACKUP_GAP : RETRY_AFTER;
    if (!force && last?.hash === hash && (!last.error || Date.now() - (last.tried ?? 0) < wait))
      return last;
    const now = new Date();
    const good = last?.error ? undefined : last;
    const files = backupFiles(content, now, good, {
      window: (n) => t("unsavedWindowN", [String(n)]),
      readme: t("backupReadme"),
    });
    const state: BackupState = {
      hash,
      time: now.getTime(),
      tried: now.getTime(),
      hour: hourKey(now),
      day: dayKey(now),
      spaces: spaces.length,
      tabs: tabTotal(content),
    };
    try {
      const reply = await helper({
        op: "write",
        files: files.map((f) => ({ path: f.path.slice(BACKUP_DIR.length + 1), text: f.text })),
      });
      state.folder = reply.dir;
    } catch (e) {
      state.error = (e as Error).message;
      state.missing = (e as { missing?: boolean }).missing === true;
      // A failed attempt keeps the time of the last good backup.
      Object.assign(state, {
        time: good?.time ?? 0,
        hour: good?.hour ?? "",
        day: good?.day ?? "",
        folder: good?.folder,
      });
      if (!good) Object.assign(state, { spaces: 0, tabs: 0 });
    }
    await api.storage.local.set({ backup: state });
    return state;
  });
  backups = run.catch(() => undefined);
  return run;
}
// After the browser profile is lost: the library is empty, but the helper still holds the last
// automatic backup. It is read in parts (a reply from the helper may not exceed 1 MB).
async function readLatestBackup(): Promise<{ data: Record<string, unknown>; dir?: string }> {
  let text = "";
  let offset: number | null = 0;
  let dir: string | undefined;
  for (let i = 0; offset !== null && i < 500; i++) {
    const r = (await helper({
      op: "read",
      path: LATEST.split("/").pop(),
      offset,
    })) as HelperReply & {
      text?: string;
      next?: number | null;
    };
    text += r.text ?? "";
    offset = r.next ?? null;
    dir = r.dir;
  }
  const data = JSON.parse(text) as Record<string, unknown>;
  readBackup(data); // Throws on anything that is not a Tabfolio backup.
  return { data, dir };
}
async function findBackup(): Promise<FoundBackup | null> {
  if ((await getSpaces()).length) return null;
  try {
    const info = (await helper({ op: "info" })) as HelperReply & { latest?: unknown };
    if (!info.latest) return null;
    const { data, dir } = await readLatestBackup();
    const created = String(data.created ?? "");
    if ((await api.storage.local.get("restoreDismissed")).restoreDismissed === created) return null;
    const spaces = readBackup(data);
    const windows = readWindows(data);
    if (!spaces.length && !windows.length) return null;
    return {
      created,
      spaces: spaces.length,
      tabs:
        spaces.reduce((n, s) => n + s.current.tabs.length, 0) +
        windows.reduce((n, w) => n + w.length, 0),
      windows: windows.length,
      dir,
    };
  } catch {
    return null; // No helper, or nothing usable: there is simply nothing to offer.
  }
}
// Restore: the library comes back (workspaces with their history and content, sections,
// templates, My Tasks), then the workspaces that were open reopen in their windows and the
// windows that held no workspace reopen as they were, their pages pending.
async function restoreBackup(): Promise<{ spaces: number; windows: number }> {
  const { data } = await readLatestBackup();
  const have = await getSpaces();
  const incoming = readBackup(data);
  const ids = (Array.isArray(data.spaces) ? data.spaces : []).map((x) =>
    String((x as { id?: unknown })?.id ?? ""),
  );
  const keys = new Set(have.map(backupSignature));
  const added = incoming.filter((x) => !keys.has(backupSignature(x)));
  const stored = await api.storage.local.get(["sections", "templates", "tasks"]);
  const merge = <T extends { id: string }>(old: T[], add: T[]) => {
    const known = new Set(old.map((x) => x.id));
    return [...old, ...add.filter((x) => !known.has(x.id))];
  };
  await api.storage.local.set({
    sections: merge(readSections(stored.sections), readSections(data.sections)),
    templates: merge(readTemplates(stored.templates), readTemplates(data.templates)),
    tasks: merge(readTasks(stored.tasks), readTasks(data.tasks)),
  });
  await save([...have, ...added]);
  const open = new Set(Array.isArray(data.open) ? data.open.map(String) : []);
  // A window still open with these pages is not opened a second time.
  const live = (await api.windows.getAll({ populate: true, windowTypes: ["normal"] }))
    .filter((w) => !w.incognito)
    .map((w) => w.tabs || []);
  let windows = 0;
  for (const [i, space] of incoming.entries()) {
    if (!open.has(ids[i]) || !added.includes(space) || !space.current.tabs.length) continue;
    if (cameBack(space.current.tabs, live)) continue;
    try {
      await restore(space, space.current, { whole: true });
      windows++;
    } catch (e) {
      console.warn("Tabfolio: reopening", space.name, (e as Error).message);
    }
  }
  for (const tabs of readWindows(data)) {
    if (cameBack(tabs, live)) continue;
    await reopenWindow(tabs);
    windows++;
  }
  return { spaces: added.length, windows };
}

// The end-to-end tests drive shortcuts and the suspender directly.
(globalThis as { TabfolioTest?: object }).TabfolioTest = {
  command: (name: string) => serial(() => command(name)),
  suspendIdle,
  toggleManager: (tab: BrowserTab) => serial(() => toggleManager(tab)),
  backup: (force = false) => backupNow(force),
  agentPoll,
  agentRun: (c: AgentCommand) => agentRun(c),
  agentConnect,
  agentConnected: () => !!agentPort,
  // What a click in the page's menu runs (the menu itself cannot be clicked by a test).
  menuClick: (id: string, tabId: number, frameId = 0) => {
    const f = MENU_FORMATS[id];
    const selection = id.startsWith("tf-sel-") && f !== "default";
    return quickSave(tabId, f, selection ? { selection, frameId } : {});
  },
  menus: () => buildMenus(),
  quickInWindow: () => {
    quickInWindow = true;
  },
};
listenForCapture(api);
api.runtime.onMessage.addListener((m: Request, sender, reply) => {
  // Resource requests of a page being saved, and the offscreen helper's traffic, are not ours.
  const raw = m as unknown as { op?: string; target?: string };
  if (raw.op === "captureFetch" || raw.target) return false;
  // Saving takes seconds per page: it does not hold the queue of tab work.
  (m.op === "savePage" ? handle(m, sender) : serial(() => handle(m, sender))).then(
    (value) => reply({ ok: true, value }),
    (e: Error) => reply({ ok: false, error: e.message }),
  );
  return true;
});

// The toolbar button counts the open tasks attached to the page in view, as Workona's Tasks
// button does.
async function badge(tab: BrowserTab | undefined) {
  if (!tab?.id || tab.incognito || !api.action?.setBadgeText) return;
  const url = toEntry(tab)?.url;
  let n = 0;
  if (url) {
    const data = await api.storage.local.get(["spaces", "tasks"]);
    const all = [
      ...readTasks(data.tasks),
      ...((data.spaces as Space[] | undefined) ?? []).flatMap((s) => s.tasks ?? []),
    ];
    n = all.filter((x) => !x.done && x.url === url).length;
  }
  await api.action.setBadgeText({ tabId: tab.id, text: n ? String(n) : "" }).catch(() => {});
}
void api.action?.setBadgeBackgroundColor?.({ color: "#2563eb" }).catch(() => {});
api.tabs.onActivated.addListener((e) => {
  void api.tabs.get(e.tabId).then(badge, () => {});
});
api.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes.spaces || changes.tasks))
    void api.tabs.query({ active: true }).then((tabs) => tabs.forEach((x) => void badge(x)));
});
