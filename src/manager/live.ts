// Live view of the browser: which window holds a workspace, the state of each saved tab, and
// the windows that are not saved as a workspace.
import { matchTabs, parseLazy, entry, type Space, type Snapshot, type Tab } from "../model.ts";

export type TabState = "open" | "pending" | "saved";
export interface LiveView {
  windowId: number | null;
  states: TabState[];
  /** The live tab for each saved tab, when present in the window. */
  tabs: (chrome.tabs.Tab | null)[];
}
export interface OpenWindow {
  windowId: number;
  /** The workspace bound to the window, if any. */
  space: Space | null;
  tabs: chrome.tabs.Tab[];
  /** Web tabs with their workspace entry (placeholders resolved to their real URL). */
  items: { tab: chrome.tabs.Tab; entry: Tab }[];
  /** The entries alone, in tab order. */
  entries: Tab[];
  focused: boolean;
}

export function anchorsOf(liveTabs: chrome.tabs.Tab[], home: string, id: string) {
  return liveTabs.filter((t) => !t.incognito && (t.pendingUrl || t.url) === home + "#" + id);
}
export function windowOf(liveTabs: chrome.tabs.Tab[], home: string, id: string): number | null {
  const ids = [...new Set(anchorsOf(liveTabs, home, id).map((t) => t.windowId))];
  return ids.length === 1 ? ids[0] : null;
}
// Live state of a saved layout: the window holding the workspace's manager tab, and for each
// saved tab whether it is loaded ("open"), a placeholder ("pending") or not in the window.
export function live(
  liveTabs: chrome.tabs.Tab[],
  home: string,
  lazyBase: string,
  space: Space,
  ver: Snapshot,
): LiveView {
  const windowId = windowOf(liveTabs, home, space.id);
  if (windowId === null)
    return { windowId: null, states: ver.tabs.map(() => "saved"), tabs: ver.tabs.map(() => null) };
  const tabs = matchTabs(
    ver.tabs,
    liveTabs.filter((t) => t.windowId === windowId),
    lazyBase,
  );
  const states = tabs.map<TabState>((t) =>
    !t ? "saved" : parseLazy(lazyBase, t.pendingUrl || t.url) ? "pending" : "open",
  );
  return { windowId, states, tabs };
}
// Every normal window with its workspace binding, in window order.
export function openWindows(
  liveTabs: chrome.tabs.Tab[],
  windows: chrome.windows.Window[],
  spaces: Space[],
  home: string,
  lazyBase: string,
): OpenWindow[] {
  const byId = new Map<string, Space>(spaces.map((s) => [s.id, s]));
  return windows
    .filter((w) => w.type === "normal" && !w.incognito && w.id !== undefined)
    .map((w) => {
      const tabs = liveTabs.filter((t) => t.windowId === w.id);
      const anchors = tabs.filter((t) => (t.pendingUrl || t.url || "").startsWith(home + "#"));
      const id =
        anchors.length === 1
          ? (anchors[0].pendingUrl || anchors[0].url || "").slice(home.length + 1)
          : null;
      const space = (id && byId.get(id)) || null;
      // A workspace shown in two windows is bound to neither; both count as unsaved here.
      const bound = space && windowOf(liveTabs, home, space.id) === w.id ? space : null;
      const items = tabs
        .map((tab) => ({ tab, entry: entry(tab, lazyBase) }))
        .filter((x): x is { tab: chrome.tabs.Tab; entry: Tab } => !!x.entry);
      return {
        windowId: w.id as number,
        space: bound,
        tabs,
        items,
        entries: items.map((x) => x.entry),
        focused: !!w.focused,
      };
    });
}
// "github.com + 16": the first web tab's host and the number of other tabs.
export function windowLabel(w: OpenWindow, plus: (n: string) => string, empty = "—"): string {
  const first = w.entries[0];
  if (!first) return empty;
  const host = new URL(first.url).hostname.replace(/^www\./, "");
  const rest = w.entries.length - 1;
  return rest > 0 ? host + " " + plus(String(rest)) : host;
}
