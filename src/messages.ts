// Messages between the manager page and the service worker.
import type { Backup } from "./model.ts";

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
  | { op: "settings"; settings: Partial<Settings> };

export interface Settings {
  /** When opening one tab, switch to the same page if it is open in any window. */
  preferExisting: boolean;
  /** Load every page when opening a workspace instead of leaving them pending. */
  eagerDefault: boolean;
  /** Link an unsaved window to a saved workspace by itself when at least 80% of its pages are open there. */
  autoLink: boolean;
}
export const DEFAULT_SETTINGS: Settings = {
  preferExisting: true,
  eagerDefault: false,
  autoLink: true,
};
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
export type ResultOf<R extends Request> = R extends { op: "create" }
  ? { id: string }
  : R extends { op: "import" }
    ? { count: number; id?: string }
    : R extends { op: "restore" }
      ? RestoreResult
      : R extends { op: "closeWindow" }
        ? { closed: boolean }
        : { ok: true };

export type Reply<T = unknown> = { ok: true; value: T } | { ok: false; error: string };
