// Pure workspace model: no browser calls except i18n. Shared by the service worker, the manager
// page, the placeholder page and the unit tests.
export const FORMAT = "tabfolio/v1";
export const HISTORY_LIMIT = 100;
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
  /** Index in the snapshot's `groups` of the browser tab group holding this tab. */
  group?: number;
}
export const GROUP_COLORS = [
  "grey",
  "blue",
  "red",
  "yellow",
  "green",
  "pink",
  "purple",
  "cyan",
  "orange",
] as const;
export type GroupColor = (typeof GROUP_COLORS)[number];
/** A browser tab group ("IJCAI", red), in the order its first tab appears. */
export interface TabGroup {
  title: string;
  color: GroupColor;
  collapsed: boolean;
}
export interface Snapshot {
  time: number;
  tabs: Tab[];
  groups?: TabGroup[];
}
/** A saved link inside a workspace, kept apart from its tabs. */
export interface Resource {
  id: string;
  url: string;
  title: string;
  description?: string;
  /** Named by hand: the name no longer follows the page's title. */
  custom?: boolean;
}
export interface ResourceSection {
  id: string;
  title: string;
  description?: string;
  collapsed?: boolean;
  items: Resource[];
}
export interface Note {
  id: string;
  title: string;
  body: string;
  updated: number;
}
export interface NoteSection {
  id: string;
  title: string;
  notes: Note[];
}
/** Where a task shows in My Tasks besides its workspace. */
export type TaskList = "today" | "soon";
export interface Task {
  id: string;
  title: string;
  done: boolean;
  created: number;
  list?: TaskList;
  /** A page attached to the task. */
  url?: string;
  linkTitle?: string;
  /** Due date, as YYYY-MM-DD. */
  due?: string;
  /** Free text details. */
  note?: string;
}
/** A labelled field shown in the workspace header (client, deadline, course…). */
export interface Property {
  label: string;
  value: string;
  hidden?: boolean;
}
export interface Space {
  id: string;
  name: string;
  color?: Color;
  current: Snapshot;
  history: Snapshot[];
  recovery: Snapshot | null;
  description?: string;
  /** The sidebar section holding the workspace. */
  section?: string;
  archived?: boolean;
  resources?: ResourceSection[];
  notes?: NoteSection[];
  tasks?: Task[];
  props?: Property[];
}
/** A named group of workspaces in the sidebar. */
export interface Section {
  id: string;
  name: string;
  collapsed?: boolean;
}
/** A reusable starting point for new workspaces. */
export interface Template {
  id: string;
  name: string;
  color?: Color;
  description?: string;
  tabs: Tab[];
  resources: ResourceSection[];
  notes: NoteSection[];
  tasks: Task[];
  props: Property[];
}
export interface Backup {
  format: string;
  spaces: Space[];
  sections?: Section[];
  templates?: Template[];
  /** Tasks that belong to no workspace (My Tasks). */
  tasks?: Task[];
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
  /** The browser tab group, or -1 (chrome.tabGroups.TAB_GROUP_ID_NONE). */
  groupId?: number;
}
/** The part of chrome.tabGroups.TabGroup the model reads. */
export interface BrowserGroup {
  id: number;
  title?: string;
  color: string;
  collapsed: boolean;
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
  resourcesDefault: "Resources",
  notesDefault: "Notes",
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
export function snapshot(tabs: Tab[], time = Date.now(), groups?: TabGroup[]): Snapshot {
  return groups?.length ? { time, tabs, groups } : { time, tabs };
}
const groupColor = (c: unknown): GroupColor =>
  GROUP_COLORS.includes(c as GroupColor) ? (c as GroupColor) : "grey";
/** What is kept of a live browser group: its name, colour and folded state. */
export const groupFrom = (g: BrowserGroup): TabGroup => ({
  title: (g.title ?? "").slice(0, 200),
  color: groupColor(g.color),
  collapsed: !!g.collapsed,
});
/** The groups some tab still marks, numbered again in the order their first tab appears. */
export function compactGroups(
  tabs: Tab[],
  groups: TabGroup[] = [],
): { tabs: Tab[]; groups: TabGroup[] } {
  const index = new Map<number, number>();
  const kept: TabGroup[] = [];
  const out = tabs.map((tab) => {
    const copy: Tab = { ...tab };
    delete copy.group;
    const g = tab.group;
    if (g === undefined || !groups[g]) return copy;
    if (!index.has(g)) {
      index.set(g, kept.length);
      kept.push(groups[g]);
    }
    copy.group = index.get(g);
    return copy;
  });
  return { tabs: out, groups: kept };
}
/** Live tabs with their entries -> the entries marked with their group, and the groups in order. */
export function withGroups(
  pairs: { tab: BrowserTab; entry: Tab }[],
  live: BrowserGroup[],
): { tabs: Tab[]; groups: TabGroup[] } {
  const byId = new Map(live.map((g) => [g.id, g]));
  const index = new Map<number, number>();
  const groups: TabGroup[] = [];
  const tabs = pairs.map(({ tab, entry }) => {
    const out: Tab = { ...entry };
    delete out.group;
    const g = tab.groupId !== undefined && tab.groupId >= 0 ? byId.get(tab.groupId) : undefined;
    if (g) {
      if (!index.has(g.id)) {
        index.set(g.id, groups.length);
        groups.push(groupFrom(g));
      }
      out.group = index.get(g.id);
    }
    return out;
  });
  return { tabs, groups };
}
/** Runs of consecutive tabs in one group: where each starts, its group and how many tabs it has. */
export function groupRuns(
  tabs: { group?: number }[],
): Map<number, { group: number; count: number }> {
  const runs = new Map<number, { group: number; count: number }>();
  let start = -1;
  tabs.forEach((t, i) => {
    if (t.group === undefined) return void (start = -1);
    if (start >= 0 && tabs[start].group === t.group) runs.get(start)!.count++;
    else {
      start = i;
      runs.set(i, { group: t.group, count: 1 });
    }
  });
  return runs;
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
const tabValues = (tabs: Tab[]) =>
  tabs.map((t) => [t.url, t.title, t.pinned, t.active, t.group ?? null]);
export function backupSignature(s: Space): string {
  const past = (v: Snapshot | null) => v && [v.time, tabValues(v.tabs), v.groups ?? null];
  return JSON.stringify([
    s.name,
    tabValues(s.current.tabs),
    s.current.groups ?? null,
    s.history.map(past),
    past(s.recovery),
  ]);
}
export function record(space: Space, tabs: Tab[], groups?: TabGroup[]): boolean {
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
  // Tabs given without groups (moved, adopted): the groups they still mark stay as they were.
  if (groups === undefined && tabs.some((t) => t.group !== undefined)) groups = old.groups;
  if (
    JSON.stringify(tabValues(old.tabs)) === JSON.stringify(tabValues(tabs)) &&
    JSON.stringify(old.groups ?? []) === JSON.stringify(groups ?? [])
  )
    return false;
  if (old.tabs.length && layout(old.tabs) !== layout(tabs)) {
    space.history = [old, ...space.history].slice(0, HISTORY_LIMIT);
    // Preserve the start of a burst of tab closures even if it exceeds the history limit.
    if (
      tabs.length < old.tabs.length &&
      (!space.recovery || old.tabs.length >= space.recovery.tabs.length)
    )
      space.recovery = old;
  }
  space.current = snapshot(tabs, Math.max(Date.now(), old.time + 1), groups);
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
// --- Page titles -----------------------------------------------------------------------------
// A page that is not loaded shows the title its site gives to every page ("ChatGPT" for every
// conversation, "Facebook", "github.com"). Such a title says nothing; the page's own title, seen
// while it was loaded or found in the browser's history, is kept in its place.
const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};
export const safeDecode = (s: string): string => {
  try {
    return decodeURI(s);
  } catch {
    return s;
  }
};
const titleKey = (url: string, title: string) => hostOf(url) + "\u0000" + fold(title.trim());
/** Titles that one site gives to three or more different pages ("Repository search results").
 *  Two addresses of one page (a chat inside and outside its project) count once, and two pages
 *  may share a real title (two chats both named "Learning plan"): neither makes a title generic. */
export function genericTitles(pages: Iterable<{ url: string; title: string }>): Set<string> {
  const keys = new Map<string, Set<string>>();
  for (const p of pages) {
    if (!p.title) continue;
    const key = titleKey(p.url, p.title);
    if (!keys.has(key)) keys.set(key, new Set());
    let page: string;
    try {
      page = pageKey(p.url);
    } catch {
      page = p.url;
    }
    keys.get(key)!.add(page);
  }
  return new Set([...keys].filter(([, k]) => k.size >= 3).map(([k]) => k));
}
/** The title names the site, not the page: empty, the address, the host or the site's name. */
export function isGenericTitle(url: string, title: string, generic?: Set<string>): boolean {
  const name = fold(title.trim());
  if (!name || name === fold(url)) return true;
  const host = hostOf(url);
  const site = host.split(".").slice(-2, -1)[0] ?? "";
  if (name === host || name === "www." + host || (site.length > 2 && name === site)) return true;
  return !!generic?.has(titleKey(url, title));
}
/** The title to keep for a page: the one shown, unless it is generic and a better one is known. */
export function betterTitle(
  url: string,
  title: string,
  known: string | undefined,
  generic?: Set<string>,
): string {
  return known &&
    known !== title &&
    isGenericTitle(url, title, generic) &&
    !isGenericTitle(url, known, generic)
    ? known
    : title;
}
/** Every page of every version of every workspace, for genericTitles. */
export function allPages(spaces: Space[]): Tab[] {
  return spaces.flatMap((s) => versions(s).flatMap((v) => v.tabs));
}
/** The page's own title wherever a saved copy of it has one (current layouts first). */
export function ownTitles(spaces: Space[], generic: Set<string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of allPages(spaces))
    if (!(p.url in out) && !isGenericTitle(p.url, p.title, generic)) out[p.url] = p.title;
  return out;
}
/** The part of an address that names the page: its id ("/c/6ac3…" in a chat), else the path. */
export function pageKey(url: string): string {
  const u = new URL(url);
  const parts = u.pathname.split("/").filter(Boolean);
  const id = [...parts].reverse().find((p) => p.length >= 8 && /\d/.test(p) && /^[\w-]+$/.test(p));
  return id ?? u.hostname + u.pathname;
}
/** Two addresses of one page: the same, or the same id on the same site ("/g/…/c/id" and "/c/id"). */
export function samePage(a: string, b: string): boolean {
  if (a.split("#")[0] === b.split("#")[0]) return true;
  try {
    const key = pageKey(a);
    return (
      hostOf(a) === hostOf(b) &&
      key !== new URL(a).hostname + new URL(a).pathname &&
      new URL(b).pathname.split("/").includes(key)
    );
  } catch {
    return false;
  }
}
/** Saved pages whose title is generic, by URL. */
export function vagueURLs(spaces: Space[], generic = genericTitles(allPages(spaces))): Set<string> {
  const out = new Set<string>();
  for (const p of allPages(spaces)) if (isGenericTitle(p.url, p.title, generic)) out.add(p.url);
  for (const s of spaces)
    for (const sec of s.resources ?? [])
      for (const r of sec.items)
        if (!r.custom && isGenericTitle(r.url, r.title, generic)) out.add(r.url);
  return out;
}
/** Put the known title in place of each generic one, in every version and resource. */
export function improveTitles(
  spaces: Space[],
  known: Record<string, string>,
  generic = genericTitles(allPages(spaces)),
): number {
  let changed = 0;
  const fix = (x: { url: string; title: string }) => {
    const next = betterTitle(x.url, x.title, known[x.url], generic);
    if (next !== x.title) {
      x.title = next;
      changed++;
    }
  };
  for (const s of spaces) {
    for (const v of [s.current, ...s.history, s.recovery]) if (v) v.tabs.forEach(fix);
    for (const sec of s.resources ?? []) for (const r of sec.items) if (!r.custom) fix(r);
  }
  return changed;
}

// Every word must occur in the title, the host, the address or the workspace name, ignoring case
// and accents. `known` holds titles remembered for pages whose saved title is generic.
export function search(
  spaces: Space[],
  query: string,
  limit = 60,
  known: Record<string, string> = {},
): SearchHit[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const found: SearchHit[] = [];
  spaces.forEach((space, order) => {
    const ver = latestTabs(space);
    ver.tabs.forEach((tab, index) => {
      const host = new URL(tab.url).hostname.replace(/^www\./, "");
      const better = known[tab.url];
      const title = fold(better && better !== tab.title ? tab.title + " " + better : tab.title),
        domain = fold(host),
        name = fold(space.name),
        address = fold(safeDecode(tab.url.replace(/^[a-z]+:\/\/(www\.)?/i, "")));
      if (
        !words.every(
          (w) => title.includes(w) || domain.includes(w) || name.includes(w) || address.includes(w),
        )
      )
        return;
      // Rank title and host hits above matches that only come from the address or the workspace.
      const score = words.reduce(
        (n, w) =>
          n +
          (domain.startsWith(w) ||
          new RegExp("(^|[^a-z0-9])" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(title)
            ? 3
            : title.includes(w) || domain.includes(w)
              ? 2
              : address.includes(w)
                ? 1
                : 0),
        0,
      );
      found.push({ space, time: ver.time, index, tab, host, score, order });
    });
  });
  found.sort((a, b) => b.score - a.score || a.order - b.order || a.index - b.index);
  return found.slice(0, limit);
}
export function readSnapshot(v: unknown): Snapshot {
  const s = v as Partial<Snapshot> | null;
  if (
    !s ||
    !Number.isSafeInteger(s.time) ||
    (s.time as number) < 0 ||
    (s.time as number) > 8640000000000000 ||
    !Array.isArray(s.tabs)
  )
    throw Error(t("errBadSession"));
  const groups: TabGroup[] = (Array.isArray(s.groups) ? s.groups.slice(0, 200) : []).map(
    (raw: unknown) => {
      const g = (raw ?? {}) as Partial<TabGroup>;
      return {
        title: typeof g.title === "string" ? g.title.slice(0, 200) : "",
        color: groupColor(g.color),
        collapsed: !!g.collapsed,
      };
    },
  );
  const tabs = s.tabs.map((raw: unknown) => {
    const x = raw as Partial<Tab> | null;
    if (!x || !webURL(x.url) || typeof x.title !== "string") throw Error(t("errBadTab"));
    const tab: Tab = { url: x.url, title: x.title, pinned: !!x.pinned, active: !!x.active };
    if (
      Number.isInteger(x.group) &&
      (x.group as number) >= 0 &&
      (x.group as number) < groups.length
    )
      tab.group = x.group;
    return tab;
  });
  return snapshot(tabs, s.time as number, groups);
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
      ...readContent(s),
      current: readSnapshot(s.current),
      history: s.history.slice(0, HISTORY_LIMIT).map(readSnapshot),
      recovery: s.recovery ? readSnapshot(s.recovery) : null,
    };
  });
}

// Space content: resources, notes, tasks, properties, description, section and archive flag.
// Every reader accepts anything and returns clean data, dropping what it cannot use, so the
// same functions guard backups, imports and edits sent by the manager page.
export const uid = (): string => crypto.randomUUID();
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const rec = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" ? (v as Record<string, unknown>) : {};
const idOf = (v: unknown): string => text(v, 64).trim() || uid();
export function readResources(v: unknown): ResourceSection[] {
  return list(v, 200).map((raw) => {
    const s = rec(raw);
    const out: ResourceSection = {
      id: idOf(s.id),
      title: text(s.title, 200).trim() || t("resourcesDefault"),
      items: list(s.items, 5000)
        .map(rec)
        .filter((r) => webURL(r.url))
        .map((r) => {
          const url = r.url as string;
          const item: Resource = {
            id: idOf(r.id),
            url,
            title: text(r.title, 500).trim() || hostOf(url),
          };
          const d = text(r.description, 2000).trim();
          if (d) item.description = d;
          if (r.custom === true) item.custom = true;
          return item;
        }),
    };
    const d = text(s.description, 2000).trim();
    if (d) out.description = d;
    if (s.collapsed === true) out.collapsed = true;
    return out;
  });
}
export function readNotes(v: unknown): NoteSection[] {
  return list(v, 200).map((raw) => {
    const s = rec(raw);
    return {
      id: idOf(s.id),
      title: text(s.title, 200).trim() || t("notesDefault"),
      notes: list(s.notes, 2000)
        .map(rec)
        .map((n) => ({
          id: idOf(n.id),
          title: text(n.title, 300),
          body: text(n.body, 200000),
          updated: Number.isSafeInteger(n.updated) ? (n.updated as number) : Date.now(),
        })),
    };
  });
}
export function readTasks(v: unknown): Task[] {
  return list(v, 5000)
    .map(rec)
    .map((x) => {
      const task: Task = {
        id: idOf(x.id),
        title: text(x.title, 1000).trim(),
        done: x.done === true,
        created: Number.isSafeInteger(x.created) ? (x.created as number) : Date.now(),
      };
      if (x.list === "today" || x.list === "soon") task.list = x.list;
      if (typeof x.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x.due)) task.due = x.due;
      const note = text(x.note, 20000);
      if (note.trim()) task.note = note;
      if (webURL(x.url)) {
        task.url = x.url;
        const lt = text(x.linkTitle, 500).trim();
        if (lt) task.linkTitle = lt;
      }
      return task;
    })
    .filter((x) => x.title);
}
export function readProps(v: unknown): Property[] {
  return list(v, 50)
    .map(rec)
    .map((p) => {
      const prop: Property = { label: text(p.label, 100).trim(), value: text(p.value, 1000) };
      if (p.hidden === true) prop.hidden = true;
      return prop;
    })
    .filter((p) => p.label);
}
export function readSections(v: unknown): Section[] {
  const seen = new Set<string>();
  return list(v, 500)
    .map(rec)
    .map((s) => {
      const sec: Section = { id: idOf(s.id), name: text(s.name, 100).trim() };
      if (s.collapsed === true) sec.collapsed = true;
      return sec;
    })
    .filter((s) => s.name && !seen.has(s.id) && !!seen.add(s.id));
}
export function readTemplates(v: unknown): Template[] {
  return list(v, 200)
    .map(rec)
    .map((x) => {
      const tpl: Template = {
        id: idOf(x.id),
        name: text(x.name, 100).trim(),
        tabs: list(x.tabs, 1000)
          .map(rec)
          .filter((tab) => webURL(tab.url))
          .map((tab) => ({
            url: tab.url as string,
            title: text(tab.title, 500) || hostOf(tab.url as string),
            pinned: tab.pinned === true,
            active: tab.active === true,
          })),
        resources: readResources(x.resources),
        notes: readNotes(x.notes),
        tasks: readTasks(x.tasks),
        props: readProps(x.props),
      };
      if (isColor(x.color)) tpl.color = x.color;
      const d = text(x.description, 2000).trim();
      if (d) tpl.description = d;
      return tpl;
    })
    .filter((x) => x.name);
}
/** The content fields of a space, cleaned; absent or empty fields are left out. */
export type Content = Pick<
  Space,
  "description" | "section" | "archived" | "resources" | "notes" | "tasks" | "props"
>;
export function readContent(v: unknown): Content {
  const s = rec(v);
  const out: Content = {};
  const d = text(s.description, 2000).trim();
  if (d) out.description = d;
  const sec = text(s.section, 64).trim();
  if (sec) out.section = sec;
  if (s.archived === true) out.archived = true;
  const r = readResources(s.resources);
  if (r.length) out.resources = r;
  const n = readNotes(s.notes);
  if (n.length) out.notes = n;
  const k = readTasks(s.tasks);
  if (k.length) out.tasks = k;
  const p = readProps(s.props);
  if (p.length) out.props = p;
  return out;
}
/** Apply a partial content edit: each field given replaces the old one; empty values remove it. */
export function applyContent(space: Space, patch: Partial<Record<keyof Content, unknown>>): void {
  const clean = readContent(patch);
  for (const key of [
    "description",
    "section",
    "archived",
    "resources",
    "notes",
    "tasks",
    "props",
  ] as const) {
    if (!(key in patch)) continue;
    if (clean[key] === undefined) delete space[key];
    else (space as unknown as Record<string, unknown>)[key] = clean[key];
  }
}
/** Fresh ids for everything copied, so a copy never shares ids with its source. */
const renew = <T extends { id: string }>(x: T): T => ({ ...x, id: uid() });
export function cloneContent(c: Omit<Template, "id" | "name" | "tabs">): Content {
  const out: Content = {};
  if (c.description) out.description = c.description;
  if (c.resources.length)
    out.resources = c.resources.map((s) => ({ ...renew(s), items: s.items.map(renew) }));
  if (c.notes.length)
    out.notes = c.notes.map((s) => ({
      ...renew(s),
      notes: s.notes.map((n) => ({ ...renew(n), updated: Date.now() })),
    }));
  const tasks = c.tasks.filter((x) => !x.done).map((x) => ({ ...renew(x), created: Date.now() }));
  if (tasks.length) out.tasks = tasks;
  if (c.props.length) out.props = c.props.map((p) => ({ ...p }));
  return out;
}
/** A template from a workspace: its latest tabs and its content, open tasks only. */
export function templateOf(space: Space, name = space.name): Template {
  const tpl: Template = {
    id: uid(),
    name,
    tabs: latestTabs(space).tabs.map(({ group: _g, ...x }) => x),
    resources: space.resources ?? [],
    notes: space.notes ?? [],
    tasks: (space.tasks ?? []).filter((x) => !x.done),
    props: space.props ?? [],
  };
  if (space.color) tpl.color = space.color;
  if (space.description) tpl.description = space.description;
  return readTemplates([tpl])[0];
}
/** A new workspace from a template; ids are fresh. */
export function fromTemplate(tpl: Template, name: string): Space {
  const s = workspace(
    name,
    tpl.tabs.map(({ group: _g, ...x }) => x),
    tpl.color,
  );
  return { ...s, ...cloneContent(tpl) };
}
/** A search hit in a workspace's resources, notes or tasks, or in My Tasks. */
export interface ContentHit {
  kind: "resource" | "note" | "task";
  space: Space | null;
  id: string;
  title: string;
  detail: string;
  url?: string;
  score: number;
}
const KINDS: Record<string, ContentHit["kind"] | "tab"> = {
  tab: "tab",
  tabs: "tab",
  resource: "resource",
  resources: "resource",
  note: "note",
  notes: "note",
  task: "task",
  tasks: "task",
};
/** A leading "tabs", "resources", "notes" or "tasks" narrows the search to that kind. */
export function searchFilter(query: string): {
  kind: ContentHit["kind"] | "tab" | null;
  rest: string;
} {
  const m = /^\s*(\S+)(\s+|$)/.exec(query);
  const kind = m ? KINDS[fold(m[1])] : undefined;
  return kind ? { kind, rest: query.slice(m![0].length) } : { kind: null, rest: query };
}
export function searchContent(
  spaces: Space[],
  query: string,
  personal: Task[] = [],
  limit = 60,
): ContentHit[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const hits: ContentHit[] = [];
  const match = (...fields: string[]) => {
    const all = fold(fields.join(" "));
    if (!words.every((w) => all.includes(w))) return 0;
    const first = fold(fields[0]);
    return words.reduce((n, w) => n + (first.includes(w) ? 2 : 1), 0);
  };
  for (const space of spaces) {
    for (const sec of space.resources ?? [])
      for (const r of sec.items) {
        const score = match(r.title, hostOf(r.url), r.description ?? "", sec.title, space.name);
        if (score)
          hits.push({
            kind: "resource",
            space,
            id: r.id,
            title: r.title,
            detail: hostOf(r.url) + " · " + space.name,
            url: r.url,
            score,
          });
      }
    for (const sec of space.notes ?? [])
      for (const n of sec.notes) {
        const score = match(n.title || n.body.split("\n")[0], n.body, sec.title, space.name);
        if (score)
          hits.push({
            kind: "note",
            space,
            id: n.id,
            title: n.title || n.body.split("\n")[0].slice(0, 120) || "…",
            detail: space.name,
            score,
          });
      }
    for (const k of space.tasks ?? []) {
      const score = match(k.title, k.linkTitle ?? "", space.name);
      if (score)
        hits.push({ kind: "task", space, id: k.id, title: k.title, detail: space.name, score });
    }
  }
  for (const k of personal) {
    const score = match(k.title, k.linkTitle ?? "");
    if (score)
      hits.push({ kind: "task", space: null, id: k.id, title: k.title, detail: "", score });
  }
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, limit);
}
export function bookmarkHTML(spaces: Space[], extra: { name: string; tabs: Tab[] }[] = []): string {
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
  const folders = [
    ...spaces.map((s) => ({
      name: s.name,
      tabs: s.current.tabs.length
        ? s.current.tabs
        : versions(s).find((v) => v.tabs.length)?.tabs || [],
    })),
    ...extra,
  ];
  const groups = folders.map(({ name, tabs }) => {
    return (
      "<DT><H3>" +
      esc(name) +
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

// Resources follow their page's title, as Workona's do, unless they were named by hand: when an
// open tab of the same address gets a new title, every matching resource takes it.
export function renameResources(spaces: Space[], url: string, title: string): boolean {
  // Unread counters ("(3) Inbox") come and go; they are not part of the name.
  const name = title
    .replace(/^\(\d+\+?\)\s*/, "")
    .trim()
    .slice(0, 500);
  if (!name || !webURL(url) || isGenericTitle(url, name)) return false;
  let changed = false;
  for (const s of spaces)
    for (const sec of s.resources ?? [])
      for (const r of sec.items)
        if (r.url === url && !r.custom && r.title !== name) {
          r.title = name;
          changed = true;
        }
  return changed;
}
/** Local date as YYYY-MM-DD. */
export const isoDay = (d: Date) =>
  d.getFullYear() +
  "-" +
  String(d.getMonth() + 1).padStart(2, "0") +
  "-" +
  String(d.getDate()).padStart(2, "0");
/** "overdue" before today, "today" on the day, otherwise null. */
export function dueState(due: string | undefined, today: string): "overdue" | "today" | null {
  if (!due) return null;
  return due < today ? "overdue" : due === today ? "today" : null;
}
/** The host without "www.", lower-cased; "" for anything that is not a web address. */
export function siteOf(url: string | undefined): string {
  if (!webURL(url)) return "";
  return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
}
/** Whether a page's host is one of the listed sites or under one of them. */
export function onSites(url: string | undefined, sites: string[]): boolean {
  const host = siteOf(url);
  return !!host && sites.some((d) => host === d || host.endsWith("." + d));
}
/** Clean a typed list of sites: one per line or comma, hosts only, no duplicates. */
export function readSites(v: unknown): string[] {
  const raw = Array.isArray(v) ? v.join("\n") : typeof v === "string" ? v : "";
  const out = raw
    .split(/[\s,]+/)
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean)
    .map((x) => {
      try {
        return new URL(x.includes("://") ? x : "https://" + x).hostname.replace(/^www\./, "");
      } catch {
        return "";
      }
    })
    .filter((x) => /^[a-z0-9.-]+\.[a-z0-9-]+$/.test(x) || x === "localhost");
  return [...new Set(out)].slice(0, 500);
}
/**
 * Which loaded tabs to suspend so that at most `limit` stay loaded: the least recently used
 * first, never those in `keep`. A limit of 0 suspends nothing.
 */
export function overLimit<T extends { id?: number; lastAccessed?: number }>(
  loaded: T[],
  limit: number,
  keep: (t: T) => boolean,
): T[] {
  if (!limit || loaded.length <= limit) return [];
  const candidates = loaded
    .filter((t) => !keep(t))
    .sort((a, b) => (a.lastAccessed ?? 0) - (b.lastAccessed ?? 0));
  return candidates.slice(0, loaded.length - limit);
}
