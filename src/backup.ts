// Automatic backups kept outside the browser profile, in the Downloads folder, so the tabs can be
// recovered whatever happens to the browser, its profile or the extension's storage.
//
// Tabfolio backups/
//   Tabfolio-latest.json   everything, rewritten after each change (import it in Tabfolio)
//   Tabfolio-latest.html   every workspace and open window as bookmarks (any browser imports it)
//   hourly/Tabfolio-hour-HH.json   the first state of each hour, kept for 24 hours
//   daily/Tabfolio-day-DD.json     the first state of each day, kept for about a month
//   README.txt             how to restore
//
// The rings overwrite files by name, so the folder never grows and nothing needs deleting.
import {
  FORMAT,
  bookmarkHTML,
  readSnapshot,
  type Section,
  type Space,
  type Tab,
  type Task,
  type Template,
} from "./model.ts";

export const BACKUP_DIR = "Tabfolio backups";
export const LATEST = BACKUP_DIR + "/Tabfolio-latest.json";

/** What a backup holds: the whole library and the windows that are not saved as a workspace. */
export interface BackupContent {
  spaces: Space[];
  sections: Section[];
  templates: Template[];
  tasks: Task[];
  /** Open windows that hold no workspace, with their pages (pending tabs as their real URL). */
  windows: { tabs: Tab[] }[];
}
/** The last backup, kept in storage.local under "backup". */
export interface BackupState {
  /** Digest of the content last written, to skip writing when nothing changed. */
  hash: string;
  time: number;
  hour: string;
  day: string;
  spaces: number;
  tabs: number;
  /** Why the last attempt failed, if it did. */
  error?: string;
}
export interface BackupFile {
  path: string;
  type: string;
  text: string;
}

const pad = (n: number) => String(n).padStart(2, "0");
export const dayKey = (d: Date) =>
  d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
export const hourKey = (d: Date) => dayKey(d) + "T" + pad(d.getHours());

/** The text that decides whether anything changed: the content alone, without a time. */
export function backupBody(c: BackupContent): string {
  return JSON.stringify({ format: FORMAT, ...c });
}
/** Saved tabs (latest layout of each workspace) plus the tabs of unsaved windows. */
export function tabTotal(c: BackupContent): number {
  return (
    c.spaces.reduce((n, s) => n + s.current.tabs.length, 0) +
    c.windows.reduce((n, w) => n + w.tabs.length, 0)
  );
}
/** The files to write now. The hourly and daily copies are written once per hour and per day. */
export function backupFiles(
  c: BackupContent,
  now: Date,
  last: Pick<BackupState, "hour" | "day"> | undefined,
  text: { window: (n: number) => string; readme: string },
): BackupFile[] {
  const json = JSON.stringify({ format: FORMAT, created: now.toISOString(), ...c });
  const JSON_TYPE = "application/json";
  const files: BackupFile[] = [];
  if (last?.hour !== hourKey(now))
    files.push({
      path: BACKUP_DIR + "/hourly/Tabfolio-hour-" + pad(now.getHours()) + ".json",
      type: JSON_TYPE,
      text: json,
    });
  if (last?.day !== dayKey(now))
    files.push({
      path: BACKUP_DIR + "/daily/Tabfolio-day-" + pad(now.getDate()) + ".json",
      type: JSON_TYPE,
      text: json,
    });
  if (!last)
    files.push({ path: BACKUP_DIR + "/README.txt", type: "text/plain", text: text.readme });
  files.push(
    { path: LATEST, type: JSON_TYPE, text: json },
    {
      path: BACKUP_DIR + "/Tabfolio-latest.html",
      type: "text/html",
      text: bookmarkHTML(
        c.spaces,
        c.windows.map((w, i) => ({ name: text.window(i + 1), tabs: w.tabs })),
      ),
    },
  );
  return files;
}
/** A data: URL holding the text as UTF-8, for chrome.downloads (a service worker has no blob URLs). */
export function dataURL(text: string, type: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return "data:" + type + ";charset=utf-8;base64," + btoa(binary);
}
/** The unsaved windows of a backup, each as a list of tabs; empty windows are dropped. */
export function readWindows(data: unknown): Tab[][] {
  const w = (data as { windows?: unknown } | null)?.windows;
  if (!Array.isArray(w)) return [];
  return w
    .slice(0, 500)
    .map((x) => readSnapshot({ time: 0, tabs: (x as { tabs?: unknown } | null)?.tabs }).tabs)
    .filter((tabs) => tabs.length > 0);
}
