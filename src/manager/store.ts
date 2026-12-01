// Application state for the manager page, as signals. Everything the components render comes
// from here; everything that changes the browser goes through `request` to the worker.
import { signal, computed, batch, effect } from "@preact/signals";
import {
  FORMAT,
  bookmarkHTML,
  latestTabs,
  search,
  suggestLinks,
  t,
  versions,
  workspace,
  webURL,
  type Backup,
  type LinkSuggestion,
  type Snapshot,
  type Space,
} from "../model.ts";
import {
  DEFAULT_SETTINGS,
  STRONG_LINK,
  type Request,
  type Reply,
  type ResultOf,
  type Settings,
} from "../messages.ts";
import { live, openWindows, windowOf, type LiveView, type OpenWindow } from "./live.ts";
import { fromWorkona, isWorkonaExport } from "../workona.ts";

export const api: typeof chrome = (globalThis as { browser?: typeof chrome }).browser ?? chrome;
export const home = api.runtime.getURL("workspace.html");
export const lazyBase = api.runtime.getURL("lazy.html");

export type Mode = "tabs" | "history";
export const spaces = signal<Space[]>([]);
export const liveTabs = signal<chrome.tabs.Tab[]>([]);
export const liveWindows = signal<chrome.windows.Window[]>([]);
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
export const busy = signal(false);
export const settings = signal<Settings>(DEFAULT_SETTINGS);

export const current = computed(() => spaces.value.find((s) => s.id === selectedId.value));
export const version = (s: Space): Snapshot =>
  (preview.value === null ? s.current : versions(s).find((v) => v.time === preview.value)) ||
  s.current;
export const viewOf = (s: Space, v: Snapshot): LiveView =>
  live(liveTabs.value, home, lazyBase, s, v);
export const windows = computed<OpenWindow[]>(() =>
  openWindows(liveTabs.value, liveWindows.value, spaces.value, home, lazyBase),
);
export const isOpen = (s: Space) => windowOf(liveTabs.value, home, s.id) !== null;
/** Unsaved windows that look like closed workspaces, best matches first. */
export const suggestions = computed<LinkSuggestion[]>(() =>
  suggestLinks(
    spaces.value.filter((s) => !isOpen(s)),
    windows.value
      .filter((w) => !w.space)
      .map((w) => ({ windowId: w.windowId, urls: w.entries.map((e) => e.url) })),
  ),
);
export const results = computed(() => search(spaces.value, query.value));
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
    const [tabs, ws] = await Promise.all([
      api.tabs.query({}),
      api.windows.getAll({ windowTypes: ["normal"] }),
    ]);
    batch(() => {
      liveTabs.value = tabs;
      liveWindows.value = ws;
    });
  } catch {
    batch(() => {
      liveTabs.value = [];
      liveWindows.value = [];
    });
  }
}
export function scheduleLive() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => void refreshLive(), 120);
}
export async function load() {
  const data = await api.storage.local.get(["spaces", "saveError", "settings"]);
  let p: Record<string, number> = {};
  try {
    p = ((await api.storage.session.get("paused")).paused as Record<string, number>) || {};
  } catch {
    p = {};
  }
  batch(() => {
    spaces.value = (data.spaces as Space[] | undefined) || [];
    settings.value = {
      ...DEFAULT_SETTINGS,
      ...((data.settings as Partial<Settings> | undefined) || {}),
    };
    paused.value = p;
    storageError.value = data.saveError ? t("autosaveError", [String(data.saveError)]) : "";
    if (!current.value && selectedWindow.value === null) selectedId.value = spaces.value[0]?.id;
  });
  await refreshLive();
}
export function choose(id: string | undefined) {
  batch(() => {
    selectedId.value = id;
    selectedWindow.value = null;
    mode.value = "tabs";
    preview.value = null;
    query.value = "";
    setStatus("");
  });
}
export function chooseWindow(windowId: number) {
  batch(() => {
    selectedWindow.value = windowId;
    selectedId.value = undefined;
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
export function focusWindow(windowId: number) {
  void run(async () => {
    await api.windows.update(windowId, { focused: true });
  });
}
export function download(type: "json" | "html") {
  const content =
    type === "json"
      ? JSON.stringify({ format: FORMAT, spaces: spaces.value }, null, 2)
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
  api.storage.onChanged.addListener((changes, area) => {
    if (
      (area === "local" && (changes.spaces || changes.saveError || changes.settings)) ||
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
    if ("url" in change || "pinned" in change || "title" in change || change.status === "complete")
      scheduleLive();
  });
  api.tabs.onActivated.addListener(scheduleLive);
  api.windows.onFocusChanged?.addListener(scheduleLive);
  api.windows.onRemoved.addListener(scheduleLive);
  api.tabs
    .getCurrent()
    .then((tab) => {
      ownWindow.value = tab?.windowId ?? null;
    })
    .catch(() => {});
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
