// Import of a Workona JSON export (workona.com/export/mydata/). Each space becomes a workspace
// with its tabs, resource sections, notes, tasks and colour; workspace groups become sidebar
// sections, archived spaces stay archived, and My Tasks (Today / Soon) become tasks of no
// workspace. The demo spaces Workona gives new accounts (every link on workona.com) are skipped.
import {
  FORMAT,
  readNotes,
  readResources,
  readTasks,
  uid,
  webURL,
  workspace,
  type Backup,
  type NoteSection,
  type Section,
  type Space,
  type Tab,
  type Task,
  type TaskList,
} from "./model.ts";

const items = (c: unknown): unknown[] =>
  Array.isArray(c) ? c : c && typeof c === "object" ? Object.values(c as object) : [];
const obj = (x: unknown): Record<string, unknown> | null =>
  x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null;
const str = (...vs: unknown[]): string => {
  for (const v of vs) if (typeof v === "string" && v.trim()) return v.trim();
  return "";
};

export const isWorkonaExport = (data: unknown): boolean =>
  !!obj(data) && ("Workspaces" in (data as object) || "Archived Workspaces" in (data as object));

function tab(url: string, title: unknown): Tab {
  return { url, title: str(title) || new URL(url).hostname, pinned: false, active: false };
}
// Workona notes come as sections of notes or as bare notes; text may be in several fields.
function notesOf(raw: unknown): NoteSection[] {
  const loose: unknown[] = [];
  const sections: unknown[] = [];
  for (const n of items(raw)) {
    const o = obj(n);
    if (!o) continue;
    if (Array.isArray(o.notes)) sections.push({ title: str(o.title), notes: o.notes.map(note) });
    else loose.push(note(o));
  }
  if (loose.length) sections.unshift({ title: "", notes: loose });
  return readNotes(sections)
    .map((s) => ({
      ...s,
      notes: s.notes.filter((n) => n.title || n.body.trim()),
    }))
    .filter((s) => s.notes.length);
}
function note(n: unknown) {
  const o = obj(n) || {};
  return { title: str(o.title), body: str(o.content, o.text, o.body, o.note) };
}
function tasksOf(raw: unknown, list?: TaskList): Task[] {
  return readTasks(
    items(raw).map((x) => {
      const o = obj(x) || {};
      const url = str(o.url);
      return {
        title: str(o.title, o.name, o.text),
        done: o.completed === true || o.done === true || o.isCompleted === true,
        list,
        ...(webURL(url) ? { url } : {}),
      };
    }),
  );
}
const onlyWorkona = (urls: string[]) =>
  urls.length > 0 && urls.every((u) => /(^|\.)workona\.com$/.test(new URL(u).hostname));

function fromSpace(
  raw: unknown,
  name: string,
  resources: "separate" | "merge" | "skip",
): Space | null {
  const sp = obj(raw);
  if (!sp) return null;
  const tabs: Tab[] = [];
  const seen = new Set<string>();
  for (const t of items(sp.tabs)) {
    const o = obj(t);
    const url = o?.url;
    if (!webURL(url) || seen.has(url)) continue;
    seen.add(url);
    tabs.push(tab(url, o?.title));
  }
  const sections = readResources(
    items(sp.resources).map((section) => {
      const o = obj(section) || {};
      return {
        title: str(o.title),
        description: str(o.description),
        items: items(o.resources).map((r) => {
          const x = obj(r) || {};
          return { url: x.url, title: str(x.title), description: str(x.description) };
        }),
      };
    }),
  ).filter((s) => s.items.length);
  if (resources === "merge")
    for (const r of sections.flatMap((s) => s.items))
      if (!seen.has(r.url)) {
        seen.add(r.url);
        tabs.push(tab(r.url, r.title));
      }
  const notes = notesOf(sp.notes);
  const tasks = tasksOf(sp.tasks);
  const kept = resources === "separate" ? sections : [];
  const urls = [...tabs.map((x) => x.url), ...kept.flatMap((s) => s.items.map((r) => r.url))];
  if (!urls.length && !notes.length && !tasks.length) return null;
  const s = workspace(name, tabs, sp.color);
  if (kept.length) s.resources = kept;
  if (notes.length) s.notes = notes;
  if (tasks.length) s.tasks = tasks;
  const d = str(sp.description);
  if (d) s.description = d;
  return s;
}
export function fromWorkona(
  data: unknown,
  {
    archive = true,
    resources = "separate",
  }: { archive?: boolean; resources?: "separate" | "merge" | "skip" } = {},
): Backup {
  const root = obj(data) || {};
  const spaces: Space[] = [];
  const sections: Section[] = [];
  for (const top of items(root.Workspaces)) {
    const group = obj(top);
    if (!group) continue;
    const title = str(group.title);
    let section: string | undefined;
    if (title && title.toLowerCase() !== "ungrouped") {
      section = uid();
      sections.push({ id: section, name: title.slice(0, 100) });
    }
    for (const sp of items(group.workspaces)) {
      const s = fromSpace(sp, str(obj(sp)?.title) || "Untitled", resources);
      if (!s) continue;
      if (section) s.section = section;
      spaces.push(s);
    }
  }
  if (archive)
    for (const sp of items(root["Archived Workspaces"])) {
      const s = fromSpace(sp, str(obj(sp)?.title) || "Untitled", resources);
      if (!s) continue;
      const urls = [
        ...s.current.tabs.map((x) => x.url),
        ...(s.resources ?? []).flatMap((r) => r.items.map((i) => i.url)),
      ];
      if (onlyWorkona(urls)) continue;
      s.archived = true;
      spaces.push(s);
    }
  const my = obj(root["My Tasks"]) || {};
  const tasks = [...tasksOf(my.Today, "today"), ...tasksOf(my.Soon, "soon")];
  const out: Backup = { format: FORMAT, spaces };
  if (sections.length) out.sections = sections;
  if (tasks.length) out.tasks = tasks;
  return out;
}

// Workona keeps a pinned tab of its own in each of its windows, titled with the workspace name.
// When Tabfolio saves such a window, that title is the name to suggest.
const WORKONA_SUFFIX = /\s*[|\-–—·:]\s*Workona\s*$/i;
export function workonaName(tabs: { url?: string; title?: string }[]): string | null {
  for (const tab of tabs) {
    let host: string;
    try {
      host = new URL(tab.url || "").hostname;
    } catch {
      continue;
    }
    if (host !== "workona.com" && !host.endsWith(".workona.com")) continue;
    const name = (tab.title || "")
      .replace(WORKONA_SUFFIX, "")
      .replace(/^Workona\s*[|\-–—·:]\s*/i, "")
      .trim();
    if (name && !/^workona$/i.test(name) && !/^https?:/i.test(name)) return name.slice(0, 200);
  }
  return null;
}
