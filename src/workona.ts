// Import of a Workona JSON export (workona.com/export/mydata/): every space becomes a
// workspace with its tabs, its resources appended, and its colour kept. The demo spaces that
// Workona archives for new accounts are skipped unless asked for.
import { FORMAT, webURL, workspace, type Backup, type Space, type Tab } from "./model.ts";

const items = (c: unknown): unknown[] =>
  Array.isArray(c) ? c : c && typeof c === "object" ? Object.values(c as object) : [];
const obj = (x: unknown): Record<string, unknown> | null =>
  x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null;

export const isWorkonaExport = (data: unknown): boolean =>
  !!obj(data) && ("Workspaces" in (data as object) || "Archived Workspaces" in (data as object));

function tab(url: string, title: unknown): Tab {
  const text = typeof title === "string" ? title.trim() : "";
  return { url, title: text || new URL(url).hostname, pinned: false, active: false };
}
function fromSpace(raw: unknown, name: string, resources: "merge" | "skip"): Space | null {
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
  if (resources === "merge")
    for (const section of items(sp.resources))
      for (const r of items(obj(section)?.resources)) {
        const o = obj(r);
        const url = o?.url;
        if (!webURL(url) || seen.has(url)) continue;
        seen.add(url);
        tabs.push(tab(url, o?.title));
      }
  if (!tabs.length) return null;
  return workspace(name, tabs, sp.color);
}
export function fromWorkona(
  data: unknown,
  {
    archive = false,
    resources = "merge",
  }: { archive?: boolean; resources?: "merge" | "skip" } = {},
): Backup {
  const root = obj(data) || {};
  const tops = items(root.Workspaces);
  const spaces: Space[] = [];
  for (const top of tops) {
    const group = obj(top);
    if (!group) continue;
    const prefix = tops.length > 1 && typeof group.title === "string" ? group.title + " / " : "";
    for (const sp of items(group.workspaces)) {
      const o = obj(sp);
      const s = fromSpace(
        sp,
        prefix + (typeof o?.title === "string" && o.title ? o.title : "Untitled"),
        resources,
      );
      if (s) spaces.push(s);
    }
  }
  if (archive)
    for (const sp of items(root["Archived Workspaces"])) {
      const o = obj(sp);
      const s = fromSpace(
        sp,
        "Archive / " + (typeof o?.title === "string" && o.title ? o.title : "Untitled"),
        resources,
      );
      if (s) spaces.push(s);
    }
  return { format: FORMAT, spaces };
}
