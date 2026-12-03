// Service worker: records every tracked window into its workspace, opens saved layouts with
// pending tabs, and answers the manager page. All tab work runs through one serial queue.
import * as model from "./model.ts";
import type { Snapshot, Space, Tab } from "./model.ts";
import {
  backupBody,
  backupFiles,
  dataURL,
  dayKey,
  hourKey,
  readWindows,
  tabTotal,
  type BackupContent,
  type BackupFile,
  type BackupState,
} from "./backup.ts";
import {
  DEFAULT_SETTINGS,
  type Destination,
  type Request,
  type RestoreResult,
  type Settings,
  type TabRef,
} from "./messages.ts";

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
} = model;
// The end-to-end tests read the model inside the worker.
(globalThis as { TabfolioModel?: typeof model }).TabfolioModel = model;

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
  const next = tabs.map(toEntry).filter((t): t is Tab => !!t);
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
  if (!closingWindows.has(windowId) && record(space, next)) await save(spaces);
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
  if ("url" in change || "title" in change || "pinned" in change || change.status === "complete")
    changed(t.windowId);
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
// The workspaces open in this session, kept in `lastOpen` so that a browser start without
// session restore can bring them back. A change is written only after a quiet spell, and never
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
    });
  }, OPEN_SETTLE);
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
    if (!last.length || !(await getSettings()).reopenOnStart) return;
    await settled();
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
  if (d.reason === "install") void reopenAfterStart();
});
api.runtime.onStartup.addListener(() => {
  api.windows
    .getAll()
    .then((ws) =>
      ws.filter((w) => !w.incognito && w.type === "normal").forEach((w) => changed(w.id)),
    );
  void reopenAfterStart();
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
  // A window that is not a workspace yet but has pages: its page opens "Save as workspace". Sent
  // once the page is in front, since only the visible page of the window acts on it.
  if (!tabs.some(anchored) && tabs.some((x) => toEntry(x)))
    await api.storage.session
      .set({ uiCommand: { name: "save-window", time: Date.now(), windowId } })
      .catch(() => {});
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
async function moveTabs(spaces: Space[], refs: TabRef[], to: Destination) {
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
  if ("newWindow" in to) {
    const [first, ...rest] = todo;
    const w = first.live
      ? await api.windows.create({ tabId: first.live.id })
      : await api.windows.create({ url: first.tab.url });
    windowId = w?.id;
    if (windowId === undefined) throw Error(t("errNormalWindow"));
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
      } else
        await api.tabs.create({
          windowId,
          url: lazyURL(lazyBase, m.tab),
          pinned: m.tab.pinned,
          active: false,
        });
    }
  } else if (target) {
    const next = latestTabs(target).tabs.map((x) => ({ ...x }));
    for (const m of todo) {
      next.push({ ...m.tab, active: false });
      if (m.live) leaving.push(m.live.id!);
    }
    dirty = record(target, next) || dirty;
  }
  // Saved tabs leave their source layouts, one change per workspace.
  const bySource = new Map<Space, { ver: Snapshot; drop: Set<number> }>();
  for (const m of todo)
    if (m.source) {
      const entry = bySource.get(m.source.space) ?? { ver: m.source.ver, drop: new Set<number>() };
      entry.drop.add(m.source.index);
      bySource.set(m.source.space, entry);
    }
  for (const [space, { ver, drop }] of bySource)
    dirty =
      record(
        space,
        ver.tabs.filter((_, i) => !drop.has(i)),
      ) || dirty;
  if (dirty) await save(spaces);
  // Live tabs that went into a closed workspace's layout leave their windows last.
  if (leaving.length) await api.tabs.remove(leaving);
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
  if (record(space, next)) await save(spaces);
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
  // A pending tab loads itself once it becomes the selected tab.
  const active = matches[activeIndex] || matches.find(Boolean);
  if (active?.id !== undefined) await api.tabs.update(active.id, { active: true });
  await api.windows.update(windowId, { focused: true });
  return { added, loaded, pending, focused: !added && !loaded };
}
// The quick panel (toolbar popup or its small window) may save, move and add tasks only.
const quickPage = api.runtime.getURL("quick.html");
const QUICK_OPS = new Set(["saveTab", "addTask", "moveTab", "settings"]);
async function handle(m: Request, sender: chrome.runtime.MessageSender): Promise<unknown> {
  const quick = (sender.url || "").split(/[?#]/)[0] === quickPage && QUICK_OPS.has(m.op);
  if (!quick && (!sender.tab || sender.tab.incognito || !isHome({ url: sender.url })))
    throw Error(t("errNormalWindow"));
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
  if (m.op === "moveTab") {
    await moveTabs(spaces, Array.isArray(m.from) ? m.from : [m.from], m.to);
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
    if (record(space, next)) await save(spaces);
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
  // ⌥D: the quick panel over the page (save or move the tab, add a task, suspend tabs).
  if (name === "save-tab") {
    const active = tabs.find((x) => x.active);
    if (active?.id === undefined || !toEntry(active)) return flash("?");
    return openQuick(windowId, active.id, "save");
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
});

// Automatic backups (src/backup.ts): written through chrome.downloads into the Downloads folder,
// outside the browser profile, so that removing the extension, a damaged profile or a lost
// storage never takes the tabs with it. A change schedules one write 30 seconds later; a
// periodic check catches anything missed. Nothing is written while the library is empty, so a
// reinstalled, empty Tabfolio cannot overwrite the last good backup.
function backupSoon() {
  if (!api.downloads || !api.alarms) return;
  void api.alarms.get("backup").then((a) => {
    if (!a) void api.alarms.create("backup", { delayInMinutes: 0.5 });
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
// The download bubble is hidden while a backup is written. A worker stopped in the middle of a
// write would leave it hidden, so each start turns it back on.
const downloadUi = (enabled: boolean) =>
  api.downloads?.setUiOptions?.({ enabled }).catch(() => undefined);
void downloadUi(true);
function downloaded(id: number): Promise<chrome.downloads.DownloadItem | undefined> {
  return new Promise((resolve) => {
    let over = false;
    const finish = async () => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      api.downloads.onChanged.removeListener(listen);
      resolve((await api.downloads.search({ id }))[0]);
    };
    const listen = (d: chrome.downloads.DownloadDelta) => {
      if (d.id === id && d.state && d.state.current !== "in_progress") void finish();
    };
    const timer = setTimeout(() => void finish(), 30000);
    api.downloads.onChanged.addListener(listen);
    // It may have finished before the listener was added.
    void api.downloads.search({ id }).then(([x]) => {
      if (x && x.state !== "in_progress") void finish();
    });
  });
}
async function writeFile(f: BackupFile) {
  const id = await api.downloads.download({
    url: dataURL(f.text, f.type),
    filename: f.path,
    conflictAction: "overwrite",
    saveAs: false,
  });
  const item = await downloaded(id);
  // The file stays on disk; only its line in the browser's download list goes.
  await api.downloads.erase({ id }).catch(() => undefined);
  if (item?.state !== "complete") throw Error(item?.error || item?.state || "download failed");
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
    if (!api.downloads) return null;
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
    };
    const last = data.backup as BackupState | undefined;
    const hash = await digest(backupBody(content));
    if (!force && last && !last.error && last.hash === hash) return last;
    const now = new Date();
    const files = backupFiles(content, now, last?.error ? undefined : last, {
      window: (n) => t("unsavedWindowN", [String(n)]),
      readme: t("backupReadme"),
    });
    const state: BackupState = {
      hash,
      time: now.getTime(),
      hour: hourKey(now),
      day: dayKey(now),
      spaces: spaces.length,
      tabs: tabTotal(content),
    };
    await downloadUi(false);
    try {
      for (const f of files) await writeFile(f);
    } catch (e) {
      state.error = (e as Error).message;
      state.hash = "";
    } finally {
      await downloadUi(true);
    }
    // A failed attempt keeps the time of the last good backup.
    if (state.error && last)
      Object.assign(state, { time: last.time, hour: last.hour, day: last.day });
    await api.storage.local.set({ backup: state });
    return state;
  });
  backups = run.catch(() => undefined);
  return run;
}
// The end-to-end tests drive shortcuts and the suspender directly.
(globalThis as { TabfolioTest?: object }).TabfolioTest = {
  command: (name: string) => serial(() => command(name)),
  suspendIdle,
  toggleManager: (tab: BrowserTab) => serial(() => toggleManager(tab)),
  backup: (force = false) => backupNow(force),
  quickInWindow: () => {
    quickInWindow = true;
  },
};
api.runtime.onMessage.addListener((m: Request, sender, reply) => {
  serial(() => handle(m, sender)).then(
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
