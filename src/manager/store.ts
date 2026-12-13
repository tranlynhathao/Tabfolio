// Application state for the manager page, as signals. Everything the components render comes
// from here; everything that changes the browser goes through `request` to the worker.
import { signal, computed, batch, effect } from "@preact/signals";
import {
  FORMAT,
  betterTitle,
  bookmarkHTML,
  fold,
  genericTitles,
  realURL,
  latestTabs,
  readSections,
  readTasks,
  readTemplates,
  safeDecode,
  search,
  searchContent,
  searchFilter,
  suggestLinks,
  t,
  versions,
  workspace,
  webURL,
  type Backup,
  type LinkSuggestion,
  type Section,
  type Snapshot,
  type NoteSection,
  type Space,
  type Task,
  type Template,
} from "../model.ts";
import {
  DEFAULT_SETTINGS,
  STRONG_LINK,
  type Destination,
  type TabRef,
  type Request,
  type Reply,
  type ResultOf,
  type Settings,
} from "../messages.ts";
import {
  live,
  openWindows,
  windowLabel,
  windowOf,
  type LiveView,
  type OpenWindow,
} from "./live.ts";
import { fromWorkona, isWorkonaExport } from "../workona.ts";
import type { BackupState } from "../backup.ts";

export const api: typeof chrome = (globalThis as { browser?: typeof chrome }).browser ?? chrome;
export const home = api.runtime.getURL("workspace.html");
export const lazyBase = api.runtime.getURL("lazy.html");

export type Mode = "tabs" | "resources" | "notes" | "tasks" | "history";
export const MODES: Mode[] = ["tabs", "resources", "notes", "tasks", "history"];
export const spaces = signal<Space[]>([]);
/** Notes typed (or ticked) but not saved yet, by workspace: a reload from storage in the
 *  meantime keeps them, so the save that follows does not write the older text back. */
export const unsavedNotes = new Map<string, NoteSection[]>();
export const liveTabs = signal<chrome.tabs.Tab[]>([]);
export const liveWindows = signal<chrome.windows.Window[]>([]);
/** The browser's tab groups, every window. */
export const liveGroups = signal<chrome.tabGroups.TabGroup[]>([]);
/** Groups folded in this page (not in the browser), by "<list>:<group>". */
export const foldedGroups = signal<Set<string>>(new Set());
export function toggleGroup(key: string) {
  const next = new Set(foldedGroups.value);
  if (!next.delete(key)) next.add(key);
  foldedGroups.value = next;
}
export const paused = signal<Record<string, number>>({});
export const selectedId = signal<string | undefined>(location.hash.slice(1) || undefined);
/** An unsaved window chosen in the sidebar, shown read-only. */
export const selectedWindow = signal<number | null>(null);
export const mode = signal<Mode>("tabs");
export const preview = signal<number | null>(null);
export const query = signal("");
export const status = signal<{ text: string; error: boolean }>({ text: "", error: false });
export const storageError = signal("");
export const ownWindow = signal<number | null>(null);
/** The last automatic backup (src/backup.ts), as the worker recorded it. */
export const backupState = signal<BackupState | null>(null);
export const busy = signal(false);
export const settings = signal<Settings>(DEFAULT_SETTINGS);
export const sections = signal<Section[]>([]);
export const templates = signal<Template[]>([]);
/** Tasks that belong to no workspace (My Tasks). */
export const personalTasks = signal<Task[]>([]);
/** A page of its own instead of a workspace: My Tasks. */
export const special = signal<"tasks" | "all" | null>(null);
/** An item to reveal after navigation (a note to expand, a task to highlight). */
export const focusItem = signal<string | null>(null);
/** A second view shown beside the first on wide screens. */
export const split = signal<Mode | null>(null);

export const current = computed(() => spaces.value.find((s) => s.id === selectedId.value));
export const version = (s: Space): Snapshot =>
  (preview.value === null ? s.current : versions(s).find((v) => v.time === preview.value)) ||
  s.current;
export const viewOf = (s: Space, v: Snapshot): LiveView =>
  live(liveTabs.value, home, lazyBase, s, v);
/** The page's own title for pages whose tab shows a generic one (src/background.ts: titles). */
export const knownTitles = signal<Record<string, string>>({});
export const windows = computed<OpenWindow[]>(() => {
  const all = openWindows(liveTabs.value, liveWindows.value, spaces.value, home, lazyBase);
  const known = knownTitles.value;
  const generic = genericTitles(all.flatMap((w) => w.entries));
  for (const w of all)
    for (const x of w.items)
      x.entry.title = betterTitle(x.entry.url, x.entry.title, known[x.entry.url], generic);
  return all;
});
export const isOpen = (s: Space) => windowOf(liveTabs.value, home, s.id) !== null;
/** Unsaved windows that look like closed workspaces, best matches first. */
export const suggestions = computed<LinkSuggestion[]>(() =>
  suggestLinks(
    spaces.value.filter((s) => !isOpen(s) && !s.archived),
    windows.value
      .filter((w) => !w.space)
      .map((w) => ({ windowId: w.windowId, urls: w.entries.map((e) => e.url) })),
  ),
);
// Search: tabs of every workspace, open tabs of unsaved windows, resources, notes and tasks.
// A leading "tabs", "resources", "notes" or "tasks" keeps only that kind.
const filter = computed(() => searchFilter(query.value));
export const results = computed(() => {
  const { kind, rest } = filter.value;
  return !kind || kind === "tab" ? search(spaces.value, rest, 60, knownTitles.value) : [];
});
export const contentResults = computed(() => {
  const { kind, rest } = filter.value;
  if (kind === "tab") return [];
  const hits = searchContent(spaces.value, rest, personalTasks.value);
  return kind ? hits.filter((h) => h.kind === kind) : hits;
});
export const looseResults = computed(() => {
  const { kind, rest } = filter.value;
  if (kind && kind !== "tab") return [];
  const words = fold(rest).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return windows.value
    .filter((w) => !w.space)
    .flatMap((w) => w.items)
    .filter(({ entry }) => {
      const all = fold(entry.title + " " + safeDecode(entry.url));
      return words.every((x) => all.includes(x));
    })
    .slice(0, 30);
});
/** Tabs being dragged from a list, to drop onto a workspace in the sidebar. */
/** Tabs being dragged from a tab list: where from (workspace, window) and the live tab ids. */
export interface DraggedTabs {
  refs: TabRef[];
  title: string;
  /** The workspace they belong to, if any. */
  from: string | null;
  /** The window they are in, when they are live tabs. */
  window?: number | null;
  /** Set when a whole browser tab group is dragged: its name. */
  group?: string;
}
export const draggedTabs = signal<DraggedTabs | null>(null);
/** The search box was focused while empty: show the recently used tabs. */
export const recentOpen = signal(false);
/** Tabs of every window, most recently used first; the manager pages and incognito left out. */
export const recentTabs = computed(() =>
  liveTabs.value
    .filter((x) => !x.incognito && webURL(realURL(x, lazyBase)))
    .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))
    .slice(0, 15),
);
/** Pages from the browser's history that match the search (needs the history permission). */
export const historyHits = signal<chrome.history.HistoryItem[]>([]);
let historyTimer: ReturnType<typeof setTimeout> | undefined;
function searchHistory() {
  clearTimeout(historyTimer);
  const { kind, rest } = filter.value;
  const text = rest.trim();
  if (!api.history || !text || (kind && kind !== "tab")) {
    if (historyHits.value.length) historyHits.value = [];
    return;
  }
  historyTimer = setTimeout(() => {
    api.history
      .search({ text, maxResults: 40, startTime: 0 })
      .then((items) => {
        if (filter.value.rest.trim() !== text) return;
        historyHits.value = items.filter((x) => webURL(x.url)).slice(0, 20);
      })
      .catch(() => (historyHits.value = []));
  }, 150);
}
/** Open a page: switch to it when it is open anywhere, otherwise open it in this window. */
export function openPage(url: string) {
  const tab = openUrls.value.get(url);
  if (tab) return focusTab(tab);
  void run(async () => {
    await api.tabs.create({ url, windowId: ownWindow.value ?? undefined });
  });
}
/** Real URLs of every open tab, for "already open" marks on resources. */
export const openUrls = computed(() => {
  const map = new Map<string, chrome.tabs.Tab>();
  for (const tab of liveTabs.value) {
    if (tab.incognito) continue;
    const url = realURL(tab, lazyBase);
    if (url && !map.has(url)) map.set(url, tab);
  }
  return map;
});
/** The manager's own window, as listed in the sidebar. */
export const here = computed(() => windows.value.find((w) => w.windowId === ownWindow.value));
/** Whether a workspace can replace what this window holds: a saved workspace or no web pages. */
export const canOpenHere = computed(() => {
  const w = here.value;
  return !!w && (!!w.space || !w.entries.length);
});
export const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const tabCount = (n: number) => (n === 1 ? t("tabOne") : t("tabMany", [String(n)]));

export function setStatus(text: string, error = false) {
  status.value = { text, error };
}
export async function run(fn: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  try {
    await fn();
  } catch (e) {
    setStatus((e as Error).message, true);
  } finally {
    busy.value = false;
  }
}
export async function request<R extends Request>(message: R): Promise<ResultOf<R>> {
  const result = (await api.runtime.sendMessage(message)) as Reply<ResultOf<R>> | undefined;
  if (!result?.ok) throw Error((result as { error?: string } | undefined)?.error || t("noReply"));
  return result.value;
}
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
export async function refreshLive() {
  try {
    const [tabs, ws, groups] = await Promise.all([
      api.tabs.query({}),
      api.windows.getAll({ windowTypes: ["normal"] }),
      api.tabGroups ? api.tabGroups.query({}).catch(() => []) : Promise.resolve([]),
    ]);
    batch(() => {
      liveTabs.value = tabs;
      liveWindows.value = ws;
      liveGroups.value = groups;
    });
  } catch {
    batch(() => {
      liveTabs.value = [];
      liveWindows.value = [];
      liveGroups.value = [];
    });
  }
}
export function scheduleLive() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => void refreshLive(), 120);
}
export async function load() {
  const data = await api.storage.local.get([
    "spaces",
    "saveError",
    "settings",
    "sections",
    "templates",
    "tasks",
    "backup",
    "titles",
  ]);
  let p: Record<string, number> = {};
  try {
    p = ((await api.storage.session.get("paused")).paused as Record<string, number>) || {};
  } catch {
    p = {};
  }
  batch(() => {
    spaces.value = ((data.spaces as Space[] | undefined) || []).map((x) =>
      unsavedNotes.has(x.id) ? { ...x, notes: unsavedNotes.get(x.id) } : x,
    );
    settings.value = {
      ...DEFAULT_SETTINGS,
      ...((data.settings as Partial<Settings> | undefined) || {}),
    };
    paused.value = p;
    sections.value = readSections(data.sections);
    templates.value = readTemplates(data.templates);
    personalTasks.value = readTasks(data.tasks);
    backupState.value = (data.backup as BackupState | undefined) ?? null;
    knownTitles.value = (data.titles as Record<string, string> | undefined) ?? {};
    storageError.value = data.saveError ? t("autosaveError", [String(data.saveError)]) : "";
    if (!current.value && selectedWindow.value === null && !special.value && !showOwnFirst)
      selectedId.value = spaces.value.find((x) => !x.archived)?.id ?? spaces.value[0]?.id;
  });
  await refreshLive();
}
// A manager tab that is not a workspace's (opened with ⌥T or the toolbar button in an unsaved
// window) starts on its own window, where it can be saved or linked, not on another workspace;
// in a window without pages it shows the library as before.
let showOwnFirst = !location.hash.slice(1);
export function choose(id: string | undefined, view: Mode = "tabs") {
  showOwnFirst = false;
  recentOpen.value = false;
  batch(() => {
    special.value = null;
    selectedId.value = id;
    selectedWindow.value = null;
    mode.value = view;
    preview.value = null;
    query.value = "";
    setStatus("");
  });
}
export function chooseTasks() {
  showOwnFirst = false;
  recentOpen.value = false;
  batch(() => {
    special.value = "tasks";
    selectedId.value = undefined;
    selectedWindow.value = null;
    preview.value = null;
    query.value = "";
    setStatus("");
  });
}
/** Every window and its tabs on one page, to control them all from here. */
export function chooseAll() {
  showOwnFirst = false;
  recentOpen.value = false;
  batch(() => {
    special.value = "all";
    selectedId.value = undefined;
    selectedWindow.value = null;
    preview.value = null;
    query.value = "";
    setStatus("");
  });
}
export function chooseWindow(windowId: number) {
  showOwnFirst = false;
  recentOpen.value = false;
  batch(() => {
    selectedWindow.value = windowId;
    selectedId.value = undefined;
    special.value = null;
    mode.value = "tabs";
    preview.value = null;
    query.value = "";
    setStatus("");
  });
}
export function describe(
  result: { focused: boolean; loaded: number; pending: number; added: number; elsewhere?: boolean },
  name: string,
  one?: number,
): string {
  if (result.elsewhere) return t("switchedElsewhere");
  if (result.focused) return one === undefined ? t("allPresent") : t("switchedTo", [name]);
  const parts: string[] = [];
  if (result.loaded) parts.push(t("loadedCount", [String(result.loaded)]));
  if (result.pending) parts.push(t("pendingCount", [String(result.pending)]));
  return (
    (result.added ? t("openedIn", [tabCount(result.added), name]) : t("updated", [name])) +
    (parts.length ? ": " + parts.join(", ") + "." : ".")
  );
}
export function openVersion(s: Space, v: Snapshot, one?: number, eager = false) {
  void run(async () => {
    const result = await request({ op: "restore", id: s.id, time: v.time, one, eager });
    setStatus(describe(result, s.name, one));
  });
}
/** Open a workspace in a new window, or go to its window when it is already open. */
export function openInNewWindow(s: Space) {
  const w = windowOf(liveTabs.value, home, s.id);
  if (w !== null) return focusWindow(w);
  openVersion(s, latest(s));
}
/** Open a workspace in this window, saving and closing what the window holds now. */
export function openHere(s: Space) {
  const before = here.value?.space?.name;
  void run(async () => {
    const result = await request({
      op: "switch",
      id: s.id,
      eager: settings.value.eagerDefault,
    });
    if (result.focused) return setStatus(t("wentToWindow", [s.name]));
    const opened = describe(result, s.name);
    setStatus(before ? t("savedAndSwitched", [before]) + " " + opened : opened);
  });
}
export function duplicateSpace(s: Space) {
  void run(async () => {
    const r = await request({ op: "duplicate", id: s.id });
    await load();
    choose(r.id);
    const copy = spaces.value.find((x) => x.id === r.id);
    setStatus(t("duplicated", [copy?.name ?? s.name]));
  });
}
/** Where a tab can go, named for the move menu. */
export interface Place {
  key: string;
  name: string;
  to: Destination;
  color?: string;
  open: boolean;
}
export const places = computed<Place[]>(() => {
  const label = (w: OpenWindow) => windowLabel(w, (n) => t("plusMore", [n]), t("emptyWindow"));
  const open: Place[] = windows.value.map((w) =>
    w.space
      ? {
          key: "s:" + w.space.id,
          name: w.space.name,
          to: { id: w.space.id },
          color: w.space.color,
          open: true,
        }
      : { key: "w:" + w.windowId, name: label(w), to: { windowId: w.windowId }, open: true },
  );
  const closed: Place[] = spaces.value
    .filter((s) => !isOpen(s))
    .map((s) => ({
      key: "s:" + s.id,
      name: s.name,
      to: { id: s.id },
      color: s.color,
      open: false,
    }));
  return [...open, ...closed];
});
export function moveTabTo(from: TabRef, title: string, place: Place | "new") {
  void run(async () => {
    await request({ op: "moveTab", from, to: place === "new" ? { newWindow: true } : place.to });
    setStatus(place === "new" ? t("movedNew", [title]) : t("moved", [title, place.name]));
  });
}
export function closeAnyWindow(windowId: number) {
  void run(async () => {
    await api.windows.remove(windowId);
    if (selectedWindow.value === windowId) selectedWindow.value = null;
    setStatus(t("closedWindow"));
  });
}
export function focusWindow(windowId: number) {
  void run(async () => {
    await api.windows.update(windowId, { focused: true });
  });
}
export function download(type: "json" | "html") {
  const content =
    type === "json"
      ? JSON.stringify(
          {
            format: FORMAT,
            spaces: spaces.value,
            sections: sections.value,
            templates: templates.value,
            tasks: personalTasks.value,
          },
          null,
          2,
        )
      : bookmarkHTML(spaces.value);
  const url = URL.createObjectURL(
    new Blob([content], { type: type === "json" ? "application/json" : "text/html;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "Tabfolio-" + new Date().toISOString().slice(0, 10) + "." + type;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  setStatus(t("backupCreated", [type.toUpperCase()]));
}
export function fromBookmarks(text: string): Backup {
  const doc = new DOMParser().parseFromString(text, "text/html");
  const result: Space[] = [];
  const folders = new Map<Element | null, Space>();
  for (const link of doc.querySelectorAll("a[href]")) {
    const url = link.getAttribute("href");
    if (!webURL(url)) continue;
    const list = link.closest("dl");
    const heading = list?.previousElementSibling;
    const name = heading?.tagName === "H3" ? heading.textContent?.trim() : t("bookmarks");
    if (!folders.has(list)) {
      const group = workspace(name || t("bookmarks"));
      result.push(group);
      folders.set(list, group);
    }
    folders.get(list)!.current.tabs.push({
      url,
      title: link.textContent?.trim() || new URL(url).hostname,
      pinned: false,
      active: false,
    });
  }
  if (!result.length) throw Error(t("noLinks"));
  return { format: FORMAT, spaces: result };
}
export async function importFile(file: File) {
  if (file.size > 32 * 1024 * 1024) throw Error(t("fileTooLarge"));
  const raw = await file.text();
  let data: Backup;
  if (raw.trimStart().startsWith("<")) data = fromBookmarks(raw);
  else {
    const json: unknown = JSON.parse(raw);
    data = isWorkonaExport(json) ? fromWorkona(json) : (json as Backup);
  }
  const r = await request({ op: "import", data });
  if (r.id) choose(r.id);
  await load();
  setStatus(r.count === 1 ? t("importedOne") : t("importedMany", [String(r.count)]));
}
export function latest(s: Space) {
  return latestTabs(s);
}
// Workspace and tab actions. Each reports in the status line.
export async function copyLink(url: string) {
  await navigator.clipboard.writeText(url);
  setStatus(t("copied"));
}
export function closeLiveTab(tabId: number, title: string) {
  void run(async () => {
    await api.tabs.remove(tabId);
    setStatus(t("closedTab", [title]));
  });
}
export function removeSavedTab(s: Space, v: Snapshot, index: number) {
  const title = v.tabs[index]?.title ?? "";
  void run(async () => {
    await request({ op: "removeTab", id: s.id, time: v.time, index });
    setStatus(t("removedTab", [title]));
  });
}
export function rename(s: Space, name: string) {
  void run(async () => {
    await request({ op: "rename", id: s.id, name });
    setStatus(t("renamed", [name]));
  });
}
export function setColor(s: Space, color: string | null) {
  void run(async () => {
    await request({ op: "color", id: s.id, color });
  });
}
export function deleteSpace(s: Space) {
  void run(async () => {
    await request({ op: "delete", id: s.id });
    if (selectedId.value === s.id) selectedId.value = undefined;
    await load();
    setStatus(t("deleted", [s.name]));
  });
}
export function closeWindow(s: Space) {
  void run(async () => {
    const r = await request({ op: "closeWindow", id: s.id });
    setStatus(t(r.closed ? "windowClosed" : "notOpen", [s.name]));
  });
}
export function moveSpace(s: Space, delta: number) {
  const ids = spaces.value.map((x) => x.id);
  const from = ids.indexOf(s.id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= ids.length) return;
  ids.splice(from, 1);
  ids.splice(to, 0, s.id);
  void run(async () => {
    await request({ op: "reorder", ids });
  });
}
export function placeBefore(draggedId: string, targetId: string) {
  if (draggedId === targetId) return;
  const ids = spaces.value.map((x) => x.id).filter((id) => id !== draggedId);
  const at = ids.indexOf(targetId);
  if (at < 0) return;
  ids.splice(at, 0, draggedId);
  void run(async () => {
    await request({ op: "reorder", ids });
  });
}
export function linkWindow(s: Space, windowId: number) {
  void run(async () => {
    await request({ op: "adopt", id: s.id, windowId });
    setStatus(t("linked", [s.name]));
  });
}
export function linkAll() {
  const todo = suggestions.value.slice();
  void run(async () => {
    let n = 0;
    for (const x of todo) {
      const s = spaces.value.find((y) => y.id === x.spaceId);
      if (!s) continue;
      await request({ op: "adopt", id: s.id, windowId: x.windowId });
      n++;
    }
    setStatus(t("linkedMany", [String(n)]));
  });
}
export function backupNow() {
  void run(async () => {
    const r = await request({ op: "backup" });
    if (!r) setStatus(t("backupNothing"));
    else if (r.missing) setStatus(t("backupNoHelper"), true);
    else if (r.error) setStatus(t("backupFailed", [r.error]), true);
    else setStatus(t("backupDone", [String(r.spaces), String(r.tabs)]));
    void checkHelper();
  });
}
/** Whether the backup helper answers, and the folder it writes to. */
export const helperState = signal<{ installed: boolean; dir?: string; error?: string } | null>(
  null,
);
export async function checkHelper() {
  try {
    helperState.value = await request({ op: "helper" });
  } catch {
    helperState.value = null;
  }
}
export function showBackupFolder() {
  void run(async () => {
    await request({ op: "helper", show: true });
  });
}
export async function copyText(text: string) {
  await navigator.clipboard.writeText(text);
  setStatus(t("copied"));
}
export function saveSettings(partial: Partial<Settings>) {
  settings.value = { ...settings.value, ...partial };
  void run(async () => {
    await request({ op: "settings", settings: partial });
  });
}
export function focusTab(tab: chrome.tabs.Tab) {
  void run(async () => {
    if (tab.id !== undefined) await api.tabs.update(tab.id, { active: true });
    if (tab.windowId !== undefined) await api.windows.update(tab.windowId, { focused: true });
  });
}
// Strong matches link themselves; each window is tried once per page load, and a failure
// (another manager page got there first) is silent.
const autoLinkTried = new Set<number>();
let autoLinking: Promise<void> = Promise.resolve();
function autoLink() {
  if (!settings.value.autoLink) return;
  const strong = suggestions.value.filter(
    (x) => x.shared >= STRONG_LINK * x.total && !autoLinkTried.has(x.windowId),
  );
  if (!strong.length) return;
  for (const x of strong) autoLinkTried.add(x.windowId);
  autoLinking = autoLinking.then(async () => {
    const names: string[] = [];
    for (const x of strong) {
      const s = spaces.value.find((y) => y.id === x.spaceId);
      if (!s) continue;
      try {
        await request({ op: "adopt", id: s.id, windowId: x.windowId });
        names.push(s.name);
      } catch {
        /* Already linked elsewhere or the window closed. */
      }
    }
    if (names.length === 1) setStatus(t("autoLinkedOne", [names[0]]));
    else if (names.length) setStatus(t("autoLinked", [String(names.length)]));
  });
}
// Wire the browser events once.
export function connect() {
  effect(autoLink);
  effect(searchHistory);
  api.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.titles)
      knownTitles.value = (changes.titles.newValue as Record<string, string> | undefined) ?? {};
    if (
      (area === "local" &&
        (changes.spaces ||
          changes.saveError ||
          changes.settings ||
          changes.sections ||
          changes.templates ||
          changes.tasks ||
          changes.backup)) ||
      (area === "session" && changes.paused)
    )
      load().catch((e: Error) => setStatus(e.message, true));
  });
  for (const event of [
    "onCreated",
    "onRemoved",
    "onMoved",
    "onAttached",
    "onDetached",
    "onReplaced",
  ] as const)
    api.tabs[event]?.addListener(scheduleLive);
  api.tabs.onUpdated.addListener((_id, change) => {
    if (
      "url" in change ||
      "pinned" in change ||
      "title" in change ||
      "groupId" in change ||
      "mutedInfo" in change ||
      "audible" in change ||
      "discarded" in change ||
      change.status === "complete"
    )
      scheduleLive();
  });
  for (const event of ["onCreated", "onUpdated", "onRemoved", "onMoved"] as const)
    api.tabGroups?.[event]?.addListener(scheduleLive);
  api.tabs.onActivated.addListener(scheduleLive);
  api.windows.onFocusChanged?.addListener(scheduleLive);
  api.windows.onRemoved.addListener(scheduleLive);
  api.tabs
    .getCurrent()
    .then((tab) => {
      ownWindow.value = tab?.windowId ?? null;
    })
    .catch(() => {});
  effect(() => {
    if (!showOwnFirst) return;
    const own = ownWindow.value;
    const w = own === null ? undefined : windows.value.find((x) => x.windowId === own);
    if (!w) return;
    if (w.space) choose(w.space.id);
    else if (w.entries.length) chooseWindow(w.windowId);
    else {
      // An empty window has nothing to save: show the library as usual.
      showOwnFirst = false;
      if (!current.value && selectedWindow.value === null && !special.value)
        selectedId.value = spaces.value.find((x) => !x.archived)?.id ?? spaces.value[0]?.id;
    }
  });
  window.addEventListener("hashchange", () => choose(location.hash.slice(1) || undefined));
  document.addEventListener("keydown", (e) => {
    const el = document.activeElement as HTMLElement | null;
    const typing = /^(INPUT|TEXTAREA)$/.test(el?.tagName || "") || el?.isContentEditable;
    if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      (document.getElementById("search") as HTMLInputElement | null)?.focus();
    }
  });
  load().catch((e: Error) => setStatus(e.message, true));
}
