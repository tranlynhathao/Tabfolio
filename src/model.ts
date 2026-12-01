// Pure workspace model: no browser calls except i18n. Shared by the service worker, the manager
// page, the placeholder page and the unit tests.
export const FORMAT = "tabfolio/v1";
const HISTORY_LIMIT = 30;
/** Workspace colours; Workona's names are a subset so imports keep theirs. */
export const COLORS = [
  "blue",
  "orange",
  "red",
  "purple",
  "magenta",
  "green",
  "teal",
  "gray",
] as const;
export type Color = (typeof COLORS)[number];
export const isColor = (v: unknown): v is Color =>
  typeof v === "string" && (COLORS as readonly string[]).includes(v);

export interface Tab {
  url: string;
  title: string;
  pinned: boolean;
  active: boolean;
}
export interface Snapshot {
  time: number;
  tabs: Tab[];
}
export interface Space {
  id: string;
  name: string;
  color?: Color;
  current: Snapshot;
  history: Snapshot[];
  recovery: Snapshot | null;
}
export interface Backup {
  format: string;
  spaces: Space[];
}
/** The part of a browser tab the model reads; chrome.tabs.Tab satisfies it. */
export interface BrowserTab {
  id?: number;
  windowId?: number;
  url?: string;
  pendingUrl?: string;
  title?: string;
  pinned?: boolean;
  active?: boolean;
  incognito?: boolean;
}
export interface SearchHit {
  space: Space;
  time: number;
  index: number;
  tab: Tab;
  host: string;
  score: number;
  order: number;
}

// Messages come from _locales; outside the extension (unit tests) English is used.
const FALLBACK: Record<string, string> = {
  errName: "Name the workspace.",
  errBadSession: "The backup has an invalid session.",
  errBadTab: "The backup has an invalid tab.",
  errNotBackup: "This file is not a Tabfolio JSON backup.",
  errBadHistory: "The history is invalid.",
};
interface I18n {
  getMessage?: (key: string, subs?: string | string[]) => string;
  getUILanguage?: () => string;
}
const i18n = (): I18n | undefined => {
  const g = globalThis as { browser?: { i18n?: I18n }; chrome?: { i18n?: I18n } };
  return g.browser?.i18n ?? g.chrome?.i18n;
};
export function t(key: string, subs?: string[]): string {
  return i18n()?.getMessage?.(key, subs) || FALLBACK[key] || key;
}
// Fill elements marked data-i18n (text) and data-i18n-<attribute> from the catalog.
export function localize(root: Document | Element): void {
  for (const el of root.querySelectorAll("*")) {
    for (const { name, value } of [...el.attributes]) {
      if (name === "data-i18n") el.textContent = t(value);
      else if (name.startsWith("data-i18n-")) el.setAttribute(name.slice(10), t(value));
    }
  }
  const lang = i18n()?.getUILanguage?.();
  const doc = root as Document;
  if (lang && doc.documentElement) doc.documentElement.lang = lang;
}
export function webURL(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const u = new URL(value);
    return ["http:", "https:"].includes(u.protocol) && !u.username && !u.password;
  } catch {
    return false;
  }
}
// A pending tab shows lazy.html#u=<url>&t=<title> until the user selects it.
// The real URL and title live in the hash, so saves never contain the placeholder.
export function lazyURL(base: string, tab: Pick<Tab, "url" | "title">): string {
  return base + "#" + new URLSearchParams({ u: tab.url, t: tab.title || "" });
}
export function parseLazy(base: string, value: unknown): { url: string; title: string } | null {
  if (!base || typeof value !== "string" || !value.startsWith(base + "#")) return null;
  const q = new URLSearchParams(value.slice(base.length + 1));
  const url = q.get("u");
  if (!webURL(url)) return null;
  return { url, title: q.get("t") || new URL(url).hostname };
}
export const realURL = (tab: BrowserTab, base: string): string => {
  const url = tab.pendingUrl || tab.url || "";
  return parseLazy(base, url)?.url || url;
};
export function entry(tab: BrowserTab, base: string): Tab | null {
  const lazy = parseLazy(base, tab.pendingUrl || tab.url);
  const url = lazy ? lazy.url : tab.pendingUrl || tab.url;
  if (!webURL(url) || tab.incognito) return null;
  const address = new URL(url);
  if (address.hostname === "workona.com" && /^\/\d+(?:\/|$)/.test(address.pathname)) return null;
  return {
    url,
    title: lazy ? lazy.title : tab.title || address.hostname,
    pinned: !!tab.pinned,
    active: !!tab.active,
  };
}
export function snapshot(tabs: Tab[], time = Date.now()): Snapshot {
  return { time, tabs };
}
export function workspace(name: unknown, tabs: Tab[] = [], color?: unknown): Space {
  const title = typeof name === "string" ? name.trim().slice(0, 100) : "";
  if (!title) throw Error(t("errName"));
  const space: Space = {
    id: crypto.randomUUID(),
    name: title,
    current: snapshot(tabs),
    history: [],
    recovery: null,
  };
  if (isColor(color)) space.color = color;
  return space;
}
const layout = (tabs: Tab[]) => JSON.stringify(tabs.map((t) => [t.url, t.pinned]));
const tabValues = (tabs: Tab[]) => tabs.map((t) => [t.url, t.title, t.pinned, t.active]);
export function backupSignature(s: Space): string {
  const past = (v: Snapshot | null) => v && [v.time, tabValues(v.tabs)];
  return JSON.stringify([s.name, tabValues(s.current.tabs), s.history.map(past), past(s.recovery)]);
}
export function record(space: Space, tabs: Tab[]): boolean {
  const old = space.current;
  // The manager can be the active tab. Retain the last selected web page.
  if (!tabs.some((t) => t.active)) {
    const prior = old.tabs.findIndex((t) => t.active);
    const match =
      tabs[prior]?.url === old.tabs[prior]?.url
        ? tabs[prior]
        : tabs.find((t) => t.url === old.tabs[prior]?.url);
    if (match) match.active = true;
  }
  if (JSON.stringify(tabValues(old.tabs)) === JSON.stringify(tabValues(tabs))) return false;
  if (old.tabs.length && layout(old.tabs) !== layout(tabs)) {
    space.history = [old, ...space.history].slice(0, HISTORY_LIMIT);
    // Preserve the start of a burst of tab closures even if it exceeds the history limit.
    if (
      tabs.length < old.tabs.length &&
      (!space.recovery || old.tabs.length >= space.recovery.tabs.length)
    )
      space.recovery = old;
  }
  space.current = snapshot(tabs, Math.max(Date.now(), old.time + 1));
  return true;
}
export function versions(space: Space): Snapshot[] {
  const all = [space.current, ...space.history, space.recovery].filter((v): v is Snapshot => !!v);
  return all.filter(
    (v, i) => all.findIndex((s) => s.time === v.time && layout(s.tabs) === layout(v.tabs)) === i,
  );
}
// Match each occurrence separately; two intentionally identical tabs are valid.
// A pending tab counts as its real URL.
export function matchTabs<T extends BrowserTab>(
  saved: Tab[],
  live: T[],
  base: string,
): (T | null)[] {
  const available = new Map<string, T[]>();
  for (const t of live) {
    const url = realURL(t, base);
    if (!available.has(url)) available.set(url, []);
    available.get(url)!.push(t);
  }
  return saved.map((t) => available.get(t.url)?.shift() || null);
}
// The newest layout that has tabs: the current one, or the last before an emptying.
export const latestTabs = (space: Space): Snapshot =>
  space.current.tabs.length
    ? space.current
    : versions(space).find((v) => v.tabs.length) || space.current;
export const fold = (text: string): string =>
  text.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
// Every word must occur in the title, the host or the workspace name, ignoring case and accents.
export function search(spaces: Space[], query: string, limit = 60): SearchHit[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const found: SearchHit[] = [];
  spaces.forEach((space, order) => {
    const ver = latestTabs(space);
    ver.tabs.forEach((tab, index) => {
      const host = new URL(tab.url).hostname.replace(/^www\./, "");
      const title = fold(tab.title),
        domain = fold(host),
        name = fold(space.name);
      if (!words.every((w) => title.includes(w) || domain.includes(w) || name.includes(w))) return;
      // Rank title and host hits above matches that only come from the workspace name.
      const score = words.reduce(
        (n, w) =>
          n +
          (domain.startsWith(w) ||
          new RegExp("(^|[^a-z0-9])" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(title)
            ? 3
            : title.includes(w) || domain.includes(w)
              ? 2
              : 0),
        0,
      );
      found.push({ space, time: ver.time, index, tab, host, score, order });
    });
  });
  found.sort((a, b) => b.score - a.score || a.order - b.order || a.index - b.index);
  return found.slice(0, limit);
}
function readSnapshot(v: unknown): Snapshot {
  const s = v as Partial<Snapshot> | null;
  if (
    !s ||
    !Number.isSafeInteger(s.time) ||
    (s.time as number) < 0 ||
    (s.time as number) > 8640000000000000 ||
    !Array.isArray(s.tabs)
  )
    throw Error(t("errBadSession"));
  const tabs = s.tabs.map((raw: unknown) => {
    const x = raw as Partial<Tab> | null;
    if (!x || !webURL(x.url) || typeof x.title !== "string") throw Error(t("errBadTab"));
    return { url: x.url, title: x.title, pinned: !!x.pinned, active: !!x.active };
  });
  return snapshot(tabs, s.time as number);
}
export function readBackup(data: unknown): Space[] {
  const d = data as Partial<Backup> | null;
  if (d?.format !== FORMAT || !Array.isArray(d.spaces)) throw Error(t("errNotBackup"));
  return d.spaces.map((raw: unknown) => {
    const s = raw as Partial<Space>;
    const out = workspace(s.name, [], s.color);
    if (!Array.isArray(s.history)) throw Error(t("errBadHistory"));
    return {
      ...out,
      current: readSnapshot(s.current),
      history: s.history.slice(0, HISTORY_LIMIT).map(readSnapshot),
      recovery: s.recovery ? readSnapshot(s.recovery) : null,
    };
  });
}
export function bookmarkHTML(spaces: Space[]): string {
  const esc = (s: string) =>
    s.replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c] as string,
    );
  const groups = spaces.map((s) => {
    const tabs = s.current.tabs.length
      ? s.current.tabs
      : versions(s).find((v) => v.tabs.length)?.tabs || [];
    return (
      "<DT><H3>" +
      esc(s.name) +
      "</H3>\n<DL><p>\n" +
      tabs.map((t) => '<DT><A HREF="' + esc(t.url) + '">' + esc(t.title) + "</A>").join("\n") +
      "\n</DL><p>"
    );
  });
  return (
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<meta charset="utf-8"><title>Tabfolio</title>\n<DL><p>\n' +
    groups.join("\n") +
    "\n</DL><p>\n"
  );
}

// Which open windows look like which saved workspaces, by shared URLs. Greedy best match
// first. A pair needs at least three shared pages and either half of the union (Jaccard) or
// 60% of the workspace's saved pages present, so a window that grew many new tabs still matches.
export interface WindowUrls {
  windowId: number;
  urls: string[];
}
export interface LinkSuggestion {
  windowId: number;
  spaceId: string;
  shared: number;
  total: number;
  score: number;
}
export function suggestLinks(spaces: Space[], windows: WindowUrls[]): LinkSuggestion[] {
  const pairs: LinkSuggestion[] = [];
  for (const w of windows) {
    const live = new Set(w.urls);
    if (!live.size) continue;
    for (const s of spaces) {
      const saved = new Set(latestTabs(s).tabs.map((t) => t.url));
      if (!saved.size) continue;
      let shared = 0;
      for (const u of saved) if (live.has(u)) shared++;
      const union = saved.size + live.size - shared;
      const score = shared / union;
      if (shared >= 3 && (score >= 0.5 || shared >= 0.6 * saved.size))
        pairs.push({ windowId: w.windowId, spaceId: s.id, shared, total: saved.size, score });
    }
  }
  pairs.sort((a, b) => b.score - a.score || b.shared - a.shared);
  const usedWindows = new Set<number>(),
    usedSpaces = new Set<string>();
  return pairs.filter((p) => {
    if (usedWindows.has(p.windowId) || usedSpaces.has(p.spaceId)) return false;
    usedWindows.add(p.windowId);
    usedSpaces.add(p.spaceId);
    return true;
  });
}
