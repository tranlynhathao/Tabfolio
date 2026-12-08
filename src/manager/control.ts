// Remote control of the browser from the manager page: live tabs, tab groups and windows. Every
// action works on any window, acts through the browser's own APIs (nothing reloads unless asked)
// and reports in the status line. Saved layouts follow through the worker's autosave.
import { t, GROUP_COLORS, type GroupColor } from "../model.ts";
import { ask, confirmAsk } from "./ask.ts";
import { api, liveGroups, liveTabs, request, run, setStatus, tabCount } from "./store.ts";
import { readsPage, type SaveFormat } from "../capture/save.ts";

const tabsOf = (ids: number[]) =>
  liveTabs.value.filter((x) => x.id !== undefined && ids.includes(x.id));
const count = (ids: number[]) => tabCount(ids.length);

export function reloadTabs(ids: number[]) {
  void run(async () => {
    for (const id of ids) await api.tabs.reload(id);
    setStatus(t("reloadedTabs", [count(ids)]));
  });
}
export function duplicateTab(id: number) {
  void run(async () => {
    await api.tabs.duplicate(id);
    setStatus(t("duplicatedTab"));
  });
}
export function setPinned(ids: number[], pinned: boolean) {
  void run(async () => {
    for (const id of ids) await api.tabs.update(id, { pinned });
    setStatus(t(pinned ? "pinnedTabs" : "unpinnedTabs", [count(ids)]));
  });
}
export function setMuted(ids: number[], muted: boolean) {
  void run(async () => {
    for (const id of ids) await api.tabs.update(id, { muted });
    setStatus(t(muted ? "mutedTabs" : "unmutedTabs", [count(ids)]));
  });
}
// Free a tab's memory; it loads again when selected. The selected tab of a window stays.
export function suspendTabs(ids: number[]) {
  void run(async () => {
    const todo = tabsOf(ids).filter((x) => !x.active && !x.discarded);
    for (const x of todo) await api.tabs.discard(x.id!).catch(() => undefined);
    setStatus(t("suspendedTabs", [tabCount(todo.length)]));
  });
}
export function closeLiveTabs(ids: number[]) {
  void run(async () => {
    if (
      ids.length > 1 &&
      !(await confirmAsk(
        t("closeTabsTitle", [count(ids)]),
        t("closeTabsText"),
        t("closeTabsTitle", [count(ids)]),
      ))
    )
      return;
    await api.tabs.remove(ids);
    setStatus(t("closedTabs", [count(ids)]));
  });
}
// Save pages as files, one after the other, with progress in the status line. Reading pages for
// HTML needs a permission the browser grants only to a click, so it is asked for here, at once.
export function savePages(tabs: chrome.tabs.Tab[], format: SaveFormat[]) {
  // Asked inside the click: the browser only shows the question for a user's gesture.
  const access = !readsPage(format)
    ? Promise.resolve(true)
    : api.permissions.request({ origins: ["<all_urls>"] }).catch(() => false);
  void run(async () => {
    if (!(await access)) return setStatus(t("saveNoAccess"), true);
    const web = tabs.filter((x) => x.id !== undefined && /^https?:/i.test(x.url ?? ""));
    if (!web.length) return setStatus(t("saveNoPages"), true);
    let ok = 0;
    const errors: string[] = [];
    for (const [i, x] of web.entries()) {
      setStatus(t("savingPage", [String(i + 1), String(web.length), x.title || x.url || ""]));
      try {
        await request({ op: "savePage", tabId: x.id!, format });
        ok++;
      } catch (e) {
        errors.push((x.title || x.url || "") + ": " + (e as Error).message);
      }
    }
    if (errors.length)
      setStatus(t("savedPagesSome", [tabCount(ok), String(errors.length), errors[0]]), true);
    else setStatus(t("savedPages", [tabCount(ok)]));
  });
}
export function newTabIn(windowId: number) {
  void run(async () => {
    await api.tabs.create({ windowId, active: true });
    await api.windows.update(windowId, { focused: true });
  });
}
export function minimizeWindow(windowId: number) {
  void run(async () => {
    await api.windows.update(windowId, { state: "minimized" });
    setStatus(t("minimizedWindow"));
  });
}

// --- Tab groups -----------------------------------------------------------------------------
const groupFields = (title = "", color: GroupColor = "blue") => [
  { name: "title", label: t("groupName"), value: title, placeholder: t("unnamedGroup") },
  {
    name: "color",
    label: t("groupColor"),
    type: "select" as const,
    value: color,
    options: GROUP_COLORS.map((c) => ({ value: c, label: t("color_" + c) })),
  },
];
/** Put tabs into a new group (asks its name and colour) or an existing one. */
export function groupTabs(ids: number[], into?: number) {
  void run(async () => {
    if (!ids.length) return;
    if (into !== undefined) {
      await api.tabs.group({ tabIds: ids as [number, ...number[]], groupId: into });
      setStatus(t("addedToGroup", [count(ids), groupName(into)]));
      return;
    }
    const v = await ask({ title: t("newGroup"), fields: groupFields(), submit: t("newGroup") });
    if (!v) return;
    const windowId = tabsOf(ids)[0]?.windowId;
    const gid: number = await api.tabs.group({
      tabIds: ids as [number, ...number[]],
      ...(windowId !== undefined ? { createProperties: { windowId } } : {}),
    });
    await api.tabGroups.update(gid, { title: v.title.trim(), color: v.color as GroupColor });
    setStatus(t("addedToGroup", [count(ids), v.title.trim() || t("unnamedGroup")]));
  });
}
export function ungroupTabs(ids: number[]) {
  void run(async () => {
    await api.tabs.ungroup(ids as [number, ...number[]]);
    setStatus(t("removedFromGroup", [count(ids)]));
  });
}
export const groupName = (gid: number) =>
  liveGroups.value.find((g) => g.id === gid)?.title || t("unnamedGroup");
export function editGroup(gid: number) {
  void run(async () => {
    // Read the group now: the page's copy may lag a change just made.
    const g = await api.tabGroups.get(gid).catch(() => null);
    if (!g) return;
    const v = await ask({
      title: t("editGroup"),
      fields: groupFields(g.title ?? "", g.color as GroupColor),
      submit: t("save"),
    });
    if (!v) return;
    await api.tabGroups.update(gid, { title: v.title.trim(), color: v.color as GroupColor });
  });
}
export function setGroupColor(gid: number, color: GroupColor) {
  void run(async () => {
    await api.tabGroups.update(gid, { color });
  });
}
export function foldGroupInBrowser(gid: number, collapsed: boolean) {
  void run(async () => {
    await api.tabGroups.update(gid, { collapsed });
  });
}
const groupTabIds = async (gid: number) =>
  (await api.tabs.query({ groupId: gid })).map((x) => x.id!).filter((x) => x !== undefined);
export function ungroup(gid: number) {
  void run(async () => {
    const name = groupName(gid);
    const ids = await groupTabIds(gid);
    if (ids.length) await api.tabs.ungroup(ids as [number, ...number[]]);
    setStatus(t("ungrouped", [name]));
  });
}
export function closeGroup(gid: number) {
  void run(async () => {
    const name = groupName(gid);
    const ids = await groupTabIds(gid);
    if (!ids.length) return;
    if (
      !(await confirmAsk(
        t("closeGroupTitle", [name]),
        t("closeGroupText", [count(ids)]),
        t("closeGroup"),
      ))
    )
      return;
    await api.tabs.remove(ids);
    setStatus(t("closedGroup", [name]));
  });
}
// The group moves as it is (name, colour, tabs, nothing reloads) into a new window beside.
export function groupToNewWindow(gid: number) {
  void run(async () => {
    const name = groupName(gid);
    const g = await api.tabGroups.get(gid);
    const w = await api.windows.create({ focused: false });
    if (w?.id === undefined) return;
    const blank = (await api.tabs.query({ windowId: w.id })).map((x) => x.id!);
    const moved = await api.tabGroups.move(gid, { windowId: w.id, index: -1 });
    if (blank.length) await api.tabs.remove(blank);
    // Across windows the browser may not keep every property: set them again.
    const id = moved?.id ?? gid;
    await api.tabGroups.update(id, { title: g.title, color: g.color, collapsed: g.collapsed });
    setStatus(t("groupMoved", [name]));
  });
}
