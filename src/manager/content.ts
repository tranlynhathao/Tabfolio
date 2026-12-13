// Actions on a workspace's content (resources, notes, tasks, properties, description), on the
// sidebar sections, templates and My Tasks. Content edits go to the worker, which owns the
// stored workspaces; they do not take the busy lock, so typing never waits for a tab action.
import { batch } from "@preact/signals";
import {
  lazyURL,
  t,
  templateOf,
  uid,
  webURL,
  type Content,
  type Note,
  type NoteSection,
  type Resource,
  type ResourceSection,
  type Section,
  type Space,
  type Task,
  type TaskList,
  type Template,
} from "../model.ts";
import type { Destination, TabRef } from "../messages.ts";
import {
  api,
  choose,
  home,
  lazyBase,
  liveTabs,
  load,
  openUrls,
  ownWindow,
  personalTasks,
  request,
  run,
  sections,
  setStatus,
  tabCount,
  spaces,
  templates,
  unsavedNotes,
  windows,
  type DraggedTabs,
} from "./store.ts";
import { windowLabel, windowOf, type OpenWindow } from "./live.ts";
import { ask, confirmAsk } from "./ask.ts";

type Patch = Partial<Record<keyof Content, unknown>>;
const fresh = (s: Space) => spaces.value.find((x) => x.id === s.id) ?? s;
/** Send a content edit; the page shows it at once and storage confirms it. */
export async function edit(s: Space, patch: Patch) {
  spaces.value = spaces.value.map((x) => (x.id === s.id ? ({ ...x, ...patch } as Space) : x));
  try {
    await request({ op: "content", id: s.id, patch });
  } catch (e) {
    setStatus((e as Error).message, true);
    await load();
  }
}
async function meta(m: { sections?: Section[]; templates?: Template[]; tasks?: Task[] }) {
  batch(() => {
    if (m.sections) sections.value = m.sections;
    if (m.templates) templates.value = m.templates;
    if (m.tasks) personalTasks.value = m.tasks;
  });
  try {
    await request({ op: "meta", ...m });
  } catch (e) {
    setStatus((e as Error).message, true);
    await load();
  }
}

// Description and properties
export async function editDescription(s: Space) {
  const v = await ask({
    title: t("descriptionTitle"),
    fields: [{ name: "d", label: t("description"), type: "textarea", value: s.description ?? "" }],
    submit: t("save"),
  });
  if (v) await edit(s, { description: v.d });
}
export async function addProperty(s: Space) {
  const v = await ask({
    title: t("addProperty"),
    fields: [
      { name: "label", label: t("propertyLabel"), required: true, placeholder: t("propertyEg") },
      { name: "value", label: t("propertyValue") },
    ],
    submit: t("add"),
  });
  if (v) await edit(s, { props: [...(s.props ?? []), { label: v.label, value: v.value }] });
}
export async function editProperty(s: Space, index: number) {
  const p = s.props?.[index];
  if (!p) return;
  const v = await ask({
    title: t("editProperty"),
    fields: [
      { name: "label", label: t("propertyLabel"), value: p.label, required: true },
      { name: "value", label: t("propertyValue"), value: p.value },
      {
        name: "show",
        label: t("propertyShow"),
        type: "select",
        value: p.hidden ? "no" : "yes",
        options: [
          { value: "yes", label: t("propertyShown") },
          { value: "no", label: t("propertyHidden") },
          { value: "remove", label: t("propertyRemove") },
        ],
      },
    ],
    submit: t("save"),
  });
  if (!v) return;
  const props = (s.props ?? []).slice();
  if (v.show === "remove") props.splice(index, 1);
  else
    props[index] = { label: v.label, value: v.value, ...(v.show === "no" ? { hidden: true } : {}) };
  await edit(s, { props });
}

// Resources
const resourcesOf = (s: Space): ResourceSection[] =>
  (fresh(s).resources ?? []).map((sec) => ({ ...sec, items: sec.items.slice() }));
export async function addResourceSection(s: Space) {
  const v = await ask({
    title: t("newResourceSection"),
    fields: [{ name: "title", label: t("sectionName"), required: true }],
    submit: t("add"),
  });
  if (!v) return;
  await edit(s, { resources: [...resourcesOf(s), { id: uid(), title: v.title, items: [] }] });
}
/** Save pages as resources of a workspace, in a section (the first one by default). */
export async function saveAsResources(
  s: Space,
  pages: { url: string; title: string }[],
  sectionId?: string,
) {
  const all = resourcesOf(s);
  let sec = all.find((x) => x.id === sectionId) ?? all[0];
  if (!sec) {
    sec = { id: uid(), title: t("resourcesDefault"), items: [] };
    all.push(sec);
  }
  const have = new Set(all.flatMap((x) => x.items.map((r) => r.url)));
  let n = 0;
  for (const p of pages)
    if (webURL(p.url) && !have.has(p.url)) {
      have.add(p.url);
      sec.items.push({ id: uid(), url: p.url, title: p.title });
      n++;
    }
  await edit(s, { resources: all });
  setStatus(n === 1 ? t("savedResourceOne") : t("savedResources", [String(n)]));
}
export async function addResources(s: Space, sectionId: string) {
  const known = new Set(resourcesOf(s).flatMap((x) => x.items.map((r) => r.url)));
  const open = windows.value
    .flatMap((w) => w.items.map((x) => x.entry))
    .filter((e, i, a) => !known.has(e.url) && a.findIndex((y) => y.url === e.url) === i)
    .slice(0, 200);
  const v = await ask({
    title: t("addResources"),
    fields: [
      { name: "url", label: t("resourceUrl"), type: "url", placeholder: "https://" },
      { name: "title", label: t("resourceTitle") },
      ...(open.length
        ? [
            {
              name: "tabs",
              label: t("fromOpenTabs"),
              type: "checks" as const,
              options: open.map((e) => ({
                value: e.url,
                label: e.title,
                hint: new URL(e.url).hostname,
              })),
            },
          ]
        : []),
    ],
    submit: t("add"),
  });
  if (!v) return;
  const pages: { url: string; title: string }[] = [];
  const typed = v.url.trim();
  if (typed) {
    const url = /^[a-z]+:/i.test(typed) ? typed : "https://" + typed;
    if (!webURL(url)) return setStatus(t("badUrl"), true);
    pages.push({ url, title: v.title.trim() || new URL(url).hostname });
  }
  for (const url of (v.tabs || "").split("\n").filter(Boolean)) {
    const e = open.find((x) => x.url === url);
    if (e) pages.push({ url, title: e.title });
  }
  if (pages.length) await saveAsResources(s, pages, sectionId);
}
export async function renameResourceSection(s: Space, sectionId: string) {
  const all = resourcesOf(s);
  const sec = all.find((x) => x.id === sectionId);
  if (!sec) return;
  const v = await ask({
    title: t("renameSection"),
    fields: [
      { name: "title", label: t("sectionName"), value: sec.title, required: true },
      { name: "d", label: t("description"), type: "textarea", value: sec.description ?? "" },
    ],
    submit: t("save"),
  });
  if (!v) return;
  sec.title = v.title;
  if (v.d.trim()) sec.description = v.d;
  else delete sec.description;
  await edit(s, { resources: all });
}
export async function updateResourceSection(
  s: Space,
  sectionId: string,
  change: (sec: ResourceSection, all: ResourceSection[]) => void,
) {
  const all = resourcesOf(s);
  const sec = all.find((x) => x.id === sectionId);
  if (!sec) return;
  change(sec, all);
  await edit(s, { resources: all });
}
export async function deleteResourceSection(s: Space, sectionId: string) {
  const sec = resourcesOf(s).find((x) => x.id === sectionId);
  if (!sec) return;
  if (
    sec.items.length &&
    !(await confirmAsk(
      t("deleteSection"),
      t("deleteResourceSectionConfirm", [sec.title, String(sec.items.length)]),
      t("delete"),
    ))
  )
    return;
  await edit(s, { resources: resourcesOf(s).filter((x) => x.id !== sectionId) });
}
export async function editResource(s: Space, id: string) {
  const all = resourcesOf(s);
  const r = all.flatMap((x) => x.items).find((x) => x.id === id);
  if (!r) return;
  const v = await ask({
    title: t("editResource"),
    fields: [
      { name: "title", label: t("resourceTitle"), value: r.title, required: true },
      { name: "url", label: t("resourceUrl"), type: "url", value: r.url, required: true },
      { name: "d", label: t("description"), type: "textarea", value: r.description ?? "" },
    ],
    submit: t("save"),
  });
  if (!v) return;
  if (!webURL(v.url)) return setStatus(t("badUrl"), true);
  // A name typed by hand no longer follows the page's title.
  if (v.title !== r.title) r.custom = true;
  r.title = v.title;
  r.url = v.url;
  if (v.d.trim()) r.description = v.d;
  else delete r.description;
  await edit(s, { resources: all });
}
export async function removeResources(s: Space, ids: string[]) {
  const drop = new Set(ids);
  await edit(s, {
    resources: resourcesOf(s).map((x) => ({ ...x, items: x.items.filter((r) => !drop.has(r.id)) })),
  });
  setStatus(t("removedResources", [String(ids.length)]));
}
/** Move a resource before another one, or to the end of a section. */
export async function placeResource(s: Space, id: string, sectionId: string, beforeId?: string) {
  const all = resourcesOf(s);
  let item: Resource | undefined;
  for (const sec of all) {
    const at = sec.items.findIndex((r) => r.id === id);
    if (at >= 0) item = sec.items.splice(at, 1)[0];
  }
  const sec = all.find((x) => x.id === sectionId);
  if (!item || !sec) return;
  const at = beforeId ? sec.items.findIndex((r) => r.id === beforeId) : -1;
  sec.items.splice(at < 0 ? sec.items.length : at, 0, item);
  await edit(s, { resources: all });
}
export async function moveResourcesTo(s: Space, ids: string[], target: Space) {
  const items = resourcesOf(s)
    .flatMap((x) => x.items)
    .filter((r) => ids.includes(r.id));
  await saveAsResources(
    target,
    items.map((r) => ({ url: r.url, title: r.title })),
  );
  await removeResources(s, ids);
  setStatus(t("movedResources", [String(items.length), target.name]));
}
/** The window resources open in: the workspace's own window, else this window. */
const targetWindow = (s: Space) =>
  windowOf(liveTabs.value, home, s.id) ?? ownWindow.value ?? undefined;
/** Open a resource: switch to it when it is open anywhere; ⌘/Ctrl opens another copy. */
export function openResource(s: Space, r: Resource, copy = false) {
  void run(async () => {
    const open = openUrls.value.get(r.url);
    if (open && !copy && open.id !== undefined) {
      await api.tabs.update(open.id, { active: true });
      if (open.windowId !== undefined) await api.windows.update(open.windowId, { focused: true });
      return;
    }
    const windowId = targetWindow(s);
    await api.tabs.create({ windowId, url: r.url, active: true });
    if (windowId !== undefined) await api.windows.update(windowId, { focused: true });
  });
}
/** Open every resource of a section that is not open yet, pending except the first. */
export function openAll(s: Space, sec: ResourceSection) {
  void run(async () => {
    const windowId = targetWindow(s);
    const todo = sec.items.filter((r) => !openUrls.value.has(r.url));
    for (const [i, r] of todo.entries())
      await api.tabs.create({
        windowId,
        url: i === 0 ? r.url : lazyURL(lazyBase, r),
        active: i === 0,
      });
    setStatus(t("openedResources", [String(todo.length)]));
  });
}
export const isOpenSpace = (s: Space) => windowOf(liveTabs.value, home, s.id) !== null;
/** Replace the tabs of the workspace's window with this section's pages (the old layout stays in History). */
export async function openOnly(s: Space, sec: ResourceSection) {
  const ok = await confirmAsk(
    t("openOnly"),
    t("openOnlyAsk", [sec.title, tabCount(sec.items.length)]),
    t("openOnly"),
    false,
  );
  if (!ok) return;
  void run(async () => {
    const r = await request({ op: "openOnly", id: s.id, section: sec.id });
    setStatus(t("openedResources", [String(r.count)]));
  });
}
/** Send links by email, with the mail app (nothing leaves the browser otherwise). */
export function mailLinks(subject: string, pages: { url: string; title: string }[]) {
  const body = pages.map((p) => p.title + "\n" + p.url).join("\n\n");
  const url =
    "mailto:?subject=" + encodeURIComponent(subject) + "&body=" + encodeURIComponent(body);
  location.href = url;
}
export function closeAll(s: Space, sec: ResourceSection) {
  void run(async () => {
    const ids = sec.items
      .map((r) => openUrls.value.get(r.url)?.id)
      .filter((x): x is number => x !== undefined);
    if (ids.length) await api.tabs.remove(ids);
    setStatus(t("closedResources", [tabCount(ids.length)]));
  });
}

// Notes
const notesOf = (s: Space): NoteSection[] =>
  (fresh(s).notes ?? []).map((sec) => ({ ...sec, notes: sec.notes.slice() }));
export async function addNote(s: Space, sectionId?: string): Promise<string> {
  const all = notesOf(s);
  let sec = all.find((x) => x.id === sectionId) ?? all[0];
  if (!sec) {
    sec = { id: uid(), title: t("notesDefault"), notes: [] };
    all.push(sec);
  }
  const note: Note = { id: uid(), title: "", body: "", updated: Date.now() };
  sec.notes.unshift(note);
  await edit(s, { notes: all });
  return note.id;
}
const noteTimers = new Map<string, ReturnType<typeof setTimeout>>();
/** Update a note; typing is saved after a short pause. */
export function changeNote(s: Space, id: string, change: Partial<Pick<Note, "title" | "body">>) {
  const all = notesOf(s);
  for (const sec of all)
    sec.notes = sec.notes.map((n) => (n.id === id ? { ...n, ...change, updated: Date.now() } : n));
  spaces.value = spaces.value.map((x) => (x.id === s.id ? { ...x, notes: all } : x));
  unsavedNotes.set(s.id, all);
  clearTimeout(noteTimers.get(s.id));
  noteTimers.set(
    s.id,
    setTimeout(() => {
      noteTimers.delete(s.id);
      const notes = unsavedNotes.get(s.id) ?? notesOf(s);
      unsavedNotes.delete(s.id);
      void edit(fresh(s), { notes });
    }, 500),
  );
}
export async function deleteNote(s: Space, id: string) {
  await edit(s, {
    notes: notesOf(s).map((sec) => ({ ...sec, notes: sec.notes.filter((n) => n.id !== id) })),
  });
}
export async function addNoteSection(s: Space) {
  const v = await ask({
    title: t("newNoteSection"),
    fields: [{ name: "title", label: t("sectionName"), required: true }],
    submit: t("add"),
  });
  if (v) await edit(s, { notes: [...notesOf(s), { id: uid(), title: v.title, notes: [] }] });
}
export async function renameNoteSection(s: Space, sectionId: string) {
  const all = notesOf(s);
  const sec = all.find((x) => x.id === sectionId);
  if (!sec) return;
  const v = await ask({
    title: t("renameSection"),
    fields: [{ name: "title", label: t("sectionName"), value: sec.title, required: true }],
    submit: t("save"),
  });
  if (!v) return;
  sec.title = v.title;
  await edit(s, { notes: all });
}
export async function deleteNoteSection(s: Space, sectionId: string) {
  const sec = notesOf(s).find((x) => x.id === sectionId);
  if (!sec) return;
  if (
    sec.notes.length &&
    !(await confirmAsk(
      t("deleteSection"),
      t("deleteNoteSectionConfirm", [sec.title, String(sec.notes.length)]),
      t("delete"),
    ))
  )
    return;
  await edit(s, { notes: notesOf(s).filter((x) => x.id !== sectionId) });
}

// Tasks: a workspace's own, or My Tasks (space null).
const tasksOf = (s: Space | null): Task[] =>
  (s ? (fresh(s).tasks ?? []) : personalTasks.value).map((x) => ({ ...x }));
async function setTasks(s: Space | null, tasks: Task[]) {
  if (s) await edit(s, { tasks });
  else await meta({ tasks });
}
export async function addTask(s: Space | null, title: string, list?: TaskList, url?: string) {
  const text = title.trim();
  if (!text) return;
  const task: Task = { id: uid(), title: text, done: false, created: Date.now() };
  if (list) task.list = list;
  if (url && webURL(url)) task.url = url;
  await setTasks(s, [...tasksOf(s), task]);
}
export async function updateTask(s: Space | null, id: string, change: Partial<Task>) {
  await setTasks(
    s,
    tasksOf(s).map((x) => {
      if (x.id !== id) return x;
      const next = { ...x, ...change };
      for (const k of Object.keys(change) as (keyof Task)[])
        if (change[k] === undefined) delete next[k];
      return next;
    }),
  );
}
export async function deleteTask(s: Space | null, id: string) {
  await setTasks(
    s,
    tasksOf(s).filter((x) => x.id !== id),
  );
}
export async function clearDone(s: Space | null) {
  await setTasks(
    s,
    tasksOf(s).filter((x) => !x.done),
  );
}
export async function setDue(s: Space | null, id: string) {
  const task = tasksOf(s).find((x) => x.id === id);
  if (!task) return;
  const v = await ask({
    title: t("taskDue"),
    text: task.title,
    fields: [{ name: "due", label: t("taskDue"), type: "date", value: task.due ?? "" }],
    submit: t("save"),
  });
  if (!v) return;
  await updateTask(s, id, { due: /^\d{4}-\d{2}-\d{2}$/.test(v.due) ? v.due : undefined });
}
export async function editTaskNote(s: Space | null, id: string) {
  const task = tasksOf(s).find((x) => x.id === id);
  if (!task) return;
  const v = await ask({
    title: t("taskNote"),
    text: task.title,
    fields: [{ name: "note", label: t("taskNote"), type: "textarea", value: task.note ?? "" }],
    submit: t("save"),
  });
  if (!v) return;
  await updateTask(s, id, { note: v.note.trim() ? v.note : undefined });
}
/** Mark every task incomplete again, to run a list as a checklist once more. */
export async function resetTasks(s: Space | null) {
  await setTasks(
    s,
    tasksOf(s).map((x) => ({ ...x, done: false })),
  );
}
export async function attachTab(s: Space | null, id: string) {
  const open = windows.value.flatMap((w) => w.items.map((x) => x.entry)).slice(0, 200);
  const v = await ask({
    title: t("attachPage"),
    fields: [
      {
        name: "url",
        label: t("fromOpenTabs"),
        type: "select",
        options: [
          { value: "", label: "—" },
          ...open.map((e) => ({ value: e.url, label: e.title })),
        ],
      },
      { name: "typed", label: t("resourceUrl"), type: "url", placeholder: "https://" },
    ],
    submit: t("attach"),
  });
  if (!v) return;
  const url = v.typed.trim() || v.url;
  if (!url) return updateTask(s, id, { url: undefined, linkTitle: undefined });
  if (!webURL(url)) return setStatus(t("badUrl"), true);
  const title = open.find((e) => e.url === url)?.title;
  await updateTask(s, id, { url, linkTitle: title });
}

// Sidebar sections
export async function newSection(): Promise<string | null> {
  const v = await ask({
    title: t("newSection"),
    fields: [{ name: "name", label: t("sectionName"), required: true }],
    submit: t("add"),
  });
  if (!v) return null;
  const id = uid();
  await meta({ sections: [...sections.value, { id, name: v.name }] });
  return id;
}
export async function renameSection(id: string) {
  const sec = sections.value.find((x) => x.id === id);
  if (!sec) return;
  const v = await ask({
    title: t("renameSection"),
    fields: [{ name: "name", label: t("sectionName"), value: sec.name, required: true }],
    submit: t("save"),
  });
  if (v)
    await meta({ sections: sections.value.map((x) => (x.id === id ? { ...x, name: v.name } : x)) });
}
export async function toggleSection(id: string) {
  await meta({
    sections: sections.value.map((x) =>
      x.id === id ? (x.collapsed ? { id: x.id, name: x.name } : { ...x, collapsed: true }) : x,
    ),
  });
}
export async function moveSection(id: string, delta: number) {
  const list = sections.value.slice();
  const from = list.findIndex((x) => x.id === id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= list.length) return;
  list.splice(to, 0, list.splice(from, 1)[0]);
  await meta({ sections: list });
}
export async function deleteSection(id: string) {
  const sec = sections.value.find((x) => x.id === id);
  if (!sec) return;
  const n = spaces.value.filter((s) => s.section === id).length;
  if (
    n &&
    !(await confirmAsk(t("deleteSection"), t("deleteSectionConfirm", [sec.name]), t("delete")))
  )
    return;
  await meta({ sections: sections.value.filter((x) => x.id !== id) });
}
/** Put a workspace in a section ("new" asks for one first), or take it out with null. */
export async function moveToSection(s: Space, sectionId: string | null) {
  const id = sectionId === "new" ? await newSection() : sectionId;
  if (sectionId === "new" && !id) return;
  await edit(s, { section: id ?? "" });
}

// Archive
export async function setArchived(s: Space, archived: boolean) {
  await edit(s, { archived });
  setStatus(t(archived ? "archivedSpace" : "unarchivedSpace", [s.name]));
}

// Templates and new workspaces
export async function saveTemplate(s: Space) {
  const v = await ask({
    title: t("saveTemplate"),
    text: t("templateHint"),
    fields: [{ name: "name", label: t("templateName"), value: s.name, required: true }],
    submit: t("save"),
  });
  if (!v) return;
  await meta({ templates: [...templates.value, templateOf(fresh(s), v.name)] });
  setStatus(t("templateSaved", [v.name]));
}
export async function deleteTemplate(id: string) {
  await meta({ templates: templates.value.filter((x) => x.id !== id) });
}
export async function newSpace(sectionId?: string) {
  const v = await ask({
    title: t("newSpace"),
    fields: [
      {
        name: "name",
        label: t("workspaceName"),
        required: true,
        placeholder: t("namePlaceholder"),
      },
      ...(templates.value.length
        ? [
            {
              name: "template",
              label: t("template"),
              type: "select" as const,
              options: [
                { value: "", label: t("noTemplate") },
                ...templates.value.map((x) => ({ value: x.id, label: x.name })),
              ],
            },
          ]
        : []),
      ...(sections.value.length
        ? [
            {
              name: "section",
              label: t("section"),
              type: "select" as const,
              value: sectionId ?? "",
              options: [
                { value: "", label: t("noSection") },
                ...sections.value.map((x) => ({ value: x.id, label: x.name })),
              ],
            },
          ]
        : []),
    ],
    submit: t("create"),
  });
  if (!v) return;
  void run(async () => {
    const r = await request({
      op: "newSpace",
      name: v.name,
      ...(v.section ? { section: v.section } : sectionId ? { section: sectionId } : {}),
      ...(v.template ? { template: v.template } : {}),
    });
    await load();
    choose(r.id);
    setStatus(t("spaceCreated", [v.name]));
  });
}
export function newBrowsingSession() {
  void run(async () => {
    await api.windows.create({ focused: true });
  });
}

// Tabs in bulk
export function closeTabs(s: Space, time: number, indexes: number[]) {
  void run(async () => {
    const r = await request({ op: "closeTabs", id: s.id, time, indexes });
    setStatus(t("closedTabs", [tabCount(r.count)]));
  });
}
export function arrangeTabs(s: Space, how: "alpha" | "domain" | "dedupe") {
  void run(async () => {
    const r = await request({ op: "arrange", id: s.id, how });
    setStatus(how === "dedupe" ? t("closedDuplicates", [tabCount(r.count)]) : t("sorted"));
  });
}
export function suspendTabs(s: Space) {
  void run(async () => {
    const r = await request({ op: "suspend", id: s.id });
    setStatus(t("suspended", [tabCount(r.count)]));
  });
}
export function moveMany(refs: TabRef[], to: Destination, name: string) {
  void run(async () => {
    await request({ op: "moveTab", from: refs, to });
    setStatus(t("movedMany", [tabCount(refs.length), name]));
  });
}
/** A whole browser tab group moves and stays one group: name, colour, folded state, order. */
export function moveGroup(refs: TabRef[], to: Destination, group: string, name: string) {
  void run(async () => {
    await request({ op: "moveTab", from: refs, to, group: true });
    setStatus(t("movedGroup", [group || t("unnamedGroup"), name]));
  });
}
/** Dragged tabs, or a dragged group, dropped on a window, a workspace or the new-window zone. */
export function moveDragged(d: DraggedTabs, to: Destination, name: string) {
  if (d.group !== undefined) moveGroup(d.refs, to, d.group, name);
  else moveMany(d.refs, to, name);
}
export async function copyLinks(pages: { url: string; title: string }[]) {
  await navigator.clipboard.writeText(pages.map((p) => p.url).join("\n"));
  setStatus(t("copiedLinks", [String(pages.length)]));
}
export function toggleMute(tab: chrome.tabs.Tab) {
  if (tab.id === undefined) return;
  void api.tabs.update(tab.id, { muted: !tab.mutedInfo?.muted });
}

// After the browser profile was lost (the library is empty), offer the helper's last automatic
// backup: restored, it brings the workspaces back and opens again the windows that were open.
let restoreAsked = false;
export async function offerRestore() {
  if (restoreAsked || document.visibilityState !== "visible") return;
  restoreAsked = true;
  const found = await request({ op: "findBackup" }).catch(() => null);
  if (!found) return;
  const when = new Date(found.created);
  const time = Number.isNaN(when.getTime())
    ? found.created
    : when.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  const yes = await ask({
    title: t("restoreTitle"),
    text: t("restoreText", [time, String(found.spaces), String(found.tabs), String(found.windows)]),
    fields: [],
    submit: t("restoreSubmit"),
  });
  if (!yes) {
    await request({ op: "dismissBackup", created: found.created }).catch(() => {});
    return;
  }
  await run(async () => {
    const r = await request({ op: "restoreBackup" });
    await load();
    setStatus(t("restoreDone", [String(r.spaces), String(r.windows)]));
  });
}

// Dragging tabs. A drop on another window or workspace moves them there; a drop on a row of the
// same list puts them before that tab.
const liveIds = (refs: TabRef[]) =>
  refs.every((r) => "tabId" in r) ? refs.map((r) => (r as { tabId: number }).tabId) : [];
/** Put dragged live tabs before `beforeId`, in the order they were dragged. */
export function reorderTabs(refs: TabRef[], beforeId: number) {
  const ids = liveIds(refs)
    .filter((id) => id !== beforeId)
    .reverse();
  if (!ids.length) return;
  void run(async () => {
    for (const id of ids) {
      const [tab, target] = await Promise.all([api.tabs.get(id), api.tabs.get(beforeId)]);
      const index =
        tab.windowId === target.windowId && tab.index < target.index
          ? target.index - 1
          : target.index;
      await api.tabs.move(id, { windowId: target.windowId, index });
      if (tab.pinned && tab.windowId !== target.windowId)
        await api.tabs.update(id, { pinned: true });
    }
    setStatus(t("reordered", [tabCount(ids.length)]));
  });
}
export const canReorder = (refs: TabRef[]) => liveIds(refs).length > 0;

// Merge and split windows.
const nameOf = (w: OpenWindow) =>
  w.space?.name ?? windowLabel(w, (n) => t("plusMore", [n]), t("emptyWindow"));
function merged(r: { windows: number; tabs: number }) {
  setStatus(
    r.windows === 1
      ? t("mergedOne", [tabCount(r.tabs)])
      : t("mergedMany", [String(r.windows), tabCount(r.tabs)]),
  );
}
/** Bring another window's pages into this one; that window closes (its workspace saved first). */
export async function mergeHere(from: number) {
  const w = windows.value.find((x) => x.windowId === from);
  if (!w || ownWindow.value === null) return;
  const ok = await confirmAsk(
    t("mergeOneTitle", [nameOf(w)]),
    t(w.space ? "mergeOneSpaceText" : "mergeOneText", [tabCount(w.entries.length)]),
    t("merge"),
    false,
  );
  if (!ok) return;
  await run(async () => merged(await request({ op: "merge", from: [from] })));
}
/** Choose windows to merge into `into` (the manager's window by default). */
export async function askMerge(into = ownWindow.value) {
  if (into === null) return;
  const others = windows.value.filter((w) => w.windowId !== into);
  if (!others.length) return setStatus(t("errNoOtherWindow"), true);
  const v = await ask({
    title: t("mergeTitle"),
    text: t("mergeText"),
    fields: [
      {
        name: "windows",
        label: t("mergeWindows"),
        type: "checks",
        // Windows with pages are ticked; an empty one is listed but left alone.
        value: others
          .filter((w) => w.entries.length)
          .map((w) => String(w.windowId))
          .join("\n"),
        options: others.map((w) => ({
          value: String(w.windowId),
          label: nameOf(w),
          hint: tabCount(w.entries.length) + (w.space ? " · " + t("mergeSavedFirst") : ""),
        })),
      },
    ],
    submit: t("merge"),
  });
  const from = (v?.windows ?? "").split("\n").filter(Boolean).map(Number);
  if (!from.length) return;
  await run(async () => merged(await request({ op: "merge", from, into })));
}
/** The pages of a window (manager tabs left out), in tab order. */
function pagesOf(windowId: number) {
  return liveTabs.value
    .filter((x) => x.windowId === windowId && x.id !== undefined)
    .filter((x) => (x.pendingUrl || x.url || "").split("#")[0] !== home)
    .sort((a, b) => a.index - b.index);
}
export function splitTabs(windowId: number, tabIds: number[]) {
  void run(async () => {
    const r = await request({ op: "split", windowId, tabIds });
    setStatus(t("splitDone", [tabCount(r.count)]));
  });
}
/** This tab and the ones after it go to a new window beside this one. */
export function splitFrom(windowId: number, tabId: number) {
  const pages = pagesOf(windowId);
  const at = pages.findIndex((x) => x.id === tabId);
  if (at < 0) return;
  if (at === 0) return setStatus(t("errSplitAll"), true);
  splitTabs(
    windowId,
    pages.slice(at).map((x) => x.id as number),
  );
}
/** The second half of the window's pages go to a new window beside it. */
export function splitInTwo(windowId: number) {
  const pages = pagesOf(windowId);
  if (pages.length < 2) return setStatus(t("errSplitFew"), true);
  splitTabs(
    windowId,
    pages.slice(Math.ceil(pages.length / 2)).map((x) => x.id as number),
  );
}
export const canSplit = (windowId: number | null) =>
  windowId !== null && pagesOf(windowId).length >= 2;
