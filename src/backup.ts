// Automatic backups kept outside the browser profile, in the Downloads folder, so the tabs can be
// recovered whatever happens to the browser, its profile or the extension's storage.
//
// Tabfolio backups/
//   Tabfolio-latest.json   everything, rewritten within a minute of a change
//   Tabfolio-latest.html   every workspace and open window as bookmarks, once an hour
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
  /** The ids of the workspaces open in a window, so that a restore can open them again. */
  open?: string[];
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
  /** When the last attempt was made, successful or not. */
  tried?: number;
  /** The folder the helper writes to. */
  folder?: string;
  /** The last attempt failed because the helper is not installed. */
  missing?: boolean;
}
/** The shortest time between two automatic backups. */
export const BACKUP_GAP = 60_000;
/** A failed backup of unchanged content is tried again after this long. */
export const RETRY_AFTER = 30 * 60_000;
export interface BackupFile {
  path: string;
  type: string;
  text: string;
}

const pad = (n: number) => String(n).padStart(2, "0");
export const dayKey = (d: Date) =>
  d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
export const hourKey = (d: Date) => dayKey(d) + "T" + pad(d.getHours());

/** What decides whether a backup is due: the pages (address and pin) of every workspace and
 * window and the workspaces' content. Switching tabs, a page changing its title or a new saved
 * version of the same pages does not call for a new backup. */
export function backupKey(c: BackupContent): string {
  const pages = (tabs: Tab[]) => tabs.map((x) => (x.pinned ? "^" : "") + x.url);
  return JSON.stringify({
    spaces: c.spaces.map((s) => ({
      ...s,
      current: pages(s.current.tabs),
      history: undefined,
      recovery: undefined,
    })),
    sections: c.sections,
    templates: c.templates,
    tasks: c.tasks,
    windows: c.windows.map((w) => pages(w.tabs)),
    open: c.open,
  });
}
/** The text of a backup without its time. */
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
  files.push({ path: LATEST, type: JSON_TYPE, text: json });
  // The bookmark copy only needs to be fresh within the hour.
  if (last?.hour !== hourKey(now))
    files.push({
      path: BACKUP_DIR + "/Tabfolio-latest.html",
      type: "text/html",
      text: bookmarkHTML(
        c.spaces,
        c.windows.map((w, i) => ({ name: text.window(i + 1), tabs: w.tabs })),
      ),
    });
  return files;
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
