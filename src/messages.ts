// Messages between the manager page and the service worker.
import type { Backup, Content, Section, Task, Template } from "./model.ts";
import type { BackupState } from "./backup.ts";
import type { SavedPage, SaveFormat } from "./capture/save.ts";
import type { Paper } from "./capture/pdf.ts";

/** A tab to move: a live tab, or a tab of a workspace's latest saved layout. */
export type TabRef = { tabId: number } | { id: string; time: number; index: number };
/** Where a moved tab goes: an open window, a workspace (open or closed) or a new window. */
export type Destination = { windowId: number } | { id: string } | { newWindow: true };

export type Request =
  | { op: "create"; name: string; windowId?: number }
  | { op: "import"; data: Backup }
  | { op: "restore"; id: string; time: number; one?: number; eager?: boolean }
  /** Drop one saved tab from a workspace's latest layout (kept in history). */
  | { op: "removeTab"; id: string; time: number; index: number }
  | { op: "rename"; id: string; name: string }
  | { op: "color"; id: string; color: string | null }
  | { op: "delete"; id: string }
  | { op: "reorder"; ids: string[] }
  /** Save the latest layout, then close the workspace's window to free memory. */
  | { op: "closeWindow"; id: string }
  /** Make an open, unsaved window the window of a saved workspace (manager tab added, tabs recorded). */
  | { op: "adopt"; id: string; windowId: number }
  | { op: "settings"; settings: Partial<Settings> }
  /** Open a workspace in the manager's own window: the window's workspace is saved and its tabs closed first. */
  | { op: "switch"; id: string; eager?: boolean }
  /** Copy a workspace's latest layout into a new workspace placed after it. */
  | { op: "duplicate"; id: string }
  /** With `group`, the tabs are one browser tab group and stay one where they arrive. */
  | { op: "moveTab"; from: TabRef | TabRef[]; to: Destination; group?: boolean }
  /** Edit a workspace's content; each field given replaces the old value. */
  | { op: "content"; id: string; patch: Partial<Record<keyof Content, unknown>> }
  /** Replace the sidebar sections, the templates or the tasks of no workspace. */
  | { op: "meta"; sections?: Section[]; templates?: Template[]; tasks?: Task[] }
  /** A new, empty workspace (no window), optionally from a template and in a section. */
  | { op: "newSpace"; name: string; section?: string; template?: string }
  /** Tidy a workspace's tabs: in its window when open, in its saved layout otherwise. */
  | { op: "arrange"; id: string; how: "alpha" | "domain" | "dedupe" }
  /** Free the memory of a workspace's loaded tabs, except the selected one. */
  | { op: "suspend"; id: string }
  /** Close or remove several tabs of a workspace's latest layout. */
  | { op: "closeTabs"; id: string; time: number; indexes: number[] }
  /** Write the backup files now, even when nothing changed since the last one. */
  | { op: "backup" }
  /** Ask the backup helper whether it is installed, or have it show its folder. */
  | { op: "helper"; show?: boolean }
  /** With an empty library: the latest automatic backup the helper holds, if any. */
  | { op: "findBackup" }
  /** Bring that backup back and open again the windows that were open when it was written. */
  | { op: "restoreBackup" }
  /** Do not offer this backup (by its time) again. */
  | { op: "dismissBackup"; created: string }
  /** Save a browser tab as a resource of a workspace, in a section (the first one by default). */
  | { op: "saveTab"; tabId: number; id: string; section?: string }
  /** Add a task to a workspace (or to My Tasks when id is absent), with a page attached. */
  | {
      op: "addTask";
      id?: string;
      title: string;
      url?: string;
      linkTitle?: string;
      due?: string;
    }
  /** Replace the tabs of a workspace's window with the pages of one resource section. */
  | { op: "openOnly"; id: string; section: string }
  /** Move every page of other windows into one window (the manager's by default); they close. */
  | { op: "merge"; from: number[]; into?: number }
  /** Move some pages of a window to a new window, beside it on screen unless beside is false. */
  | { op: "split"; windowId: number; tabIds: number[]; beside?: boolean }
  /** Save a live tab as files (Downloads/Tabfolio): one HTML file, a PDF that looks like the
   *  screen, a picture of the whole page, the readable text as Markdown; "both" = HTML and PDF. */
  | { op: "savePage"; tabId: number; format: SaveFormat | SaveFormat[] | "both" | "all" };

export interface Settings {
  /** Keep a connection to the helper open so that local agents (tabfolio-agent) are answered at once. */
  agentListen: boolean;
  /** When opening one tab, switch to the same page if it is open in any window. */
  preferExisting: boolean;
  /** Load every page when opening a workspace instead of leaving them pending. */
  eagerDefault: boolean;
  /** Link an unsaved window to a saved workspace by itself when at least 80% of its pages are open there. */
  autoLink: boolean;
  /** "Open workspace" opens in a new window, or in this window when it holds nothing unsaved. */
  openMode: "window" | "here";
  /** Suspend tabs left unused for this many minutes; 0 turns it off. */
  suspendAfter: number;
  /** Keep at most this many tabs loaded, suspending the least recently used; 0 turns it off. */
  suspendLimit: number;
  /** Sites whose tabs are never suspended (hosts; subdomains included). */
  neverSuspend: string[];
  /** When the browser starts without restoring them, reopen the workspaces that were open. */
  reopenOnStart: boolean;
  /** Keep a backup of every workspace and open window in Downloads/Tabfolio backups. */
  backup: boolean;
  /** What the page's right-click menu and the save shortcut make by default. */
  saveFormats: SaveFormat[];
  /** PDF: one page as tall as the page, or A4 / Letter pages with the screen's look. */
  savePaper: Paper;
  /** Scroll through a page before saving it, so that what loads on scrolling is there. */
  saveScroll: boolean;
  /** Files go into folders named after the workspace and the tab group. */
  saveFolders: boolean;
}
export const DEFAULT_SETTINGS: Settings = {
  agentListen: true,
  preferExisting: true,
  eagerDefault: false,
  autoLink: true,
  openMode: "window",
  suspendAfter: 0,
  suspendLimit: 0,
  neverSuspend: [],
  reopenOnStart: true,
  backup: true,
  saveFormats: ["html", "pdf"],
  savePaper: "long",
  saveScroll: true,
  saveFolders: true,
};
/** A page saved as files, as listed in Settings (newest first, at most SAVED_LIMIT). */
export interface SavedRecord {
  time: number;
  title: string;
  url: string;
  files: string[];
  downloads: number[];
  selection?: boolean;
}
export const SAVED_LIMIT = 100;
export const SUSPEND_CHOICES = [0, 15, 30, 60, 120, 240];
export const LIMIT_CHOICES = [0, 10, 20, 30, 50, 100];
/** A suggestion strong enough to act on without asking. */
export const STRONG_LINK = 0.8;

export interface RestoreResult {
  added: number;
  loaded: number;
  pending: number;
  focused: boolean;
  /** The page was already open in another window and that tab was activated. */
  elsewhere?: boolean;
}
export type ResultOf<R extends Request> = R extends
  { op: "create" } | { op: "duplicate" } | { op: "newSpace" }
  ? { id: string }
  : R extends { op: "import" }
    ? { count: number; id?: string }
    : R extends { op: "restore" } | { op: "switch" }
      ? RestoreResult
      : R extends { op: "closeWindow" }
        ? { closed: boolean }
        : R extends { op: "suspend" } | { op: "arrange" } | { op: "closeTabs" }
          ? { count: number }
          : R extends { op: "backup" }
            ? BackupState | null
            : R extends { op: "saveTab" }
              ? { added: boolean }
              : R extends { op: "openOnly" }
                ? { count: number }
                : R extends { op: "merge" }
                  ? { windows: number; tabs: number }
                  : R extends { op: "split" }
                    ? { windowId: number; count: number }
                    : R extends { op: "helper" }
                      ? { installed: boolean; dir?: string; error?: string }
                      : R extends { op: "findBackup" }
                        ? FoundBackup | null
                        : R extends { op: "restoreBackup" }
                          ? { spaces: number; windows: number }
                          : R extends { op: "savePage" }
                            ? SavedPage
                            : { ok: true };

/** An automatic backup found by the helper: when it was written and what it holds. */
export interface FoundBackup {
  created: string;
  spaces: number;
  tabs: number;
  windows: number;
  dir?: string;
}
export type Reply<T = unknown> = { ok: true; value: T } | { ok: false; error: string };
