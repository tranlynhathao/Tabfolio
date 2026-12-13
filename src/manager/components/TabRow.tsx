import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { Favicon } from "./Favicon.tsx";
import { ArrowIcon, ChevronIcon } from "./Icons.tsx";
import { t, type TabGroup } from "../../model.ts";
import type { TabState } from "../live.ts";
import { draggedTabs } from "../store.ts";

export const STATE: Record<TabState, [string, string]> = {
  open: ["stateOpen", "actionGoTo"],
  pending: ["statePending", "actionLoad"],
  saved: ["stateSaved", "actionOpen"],
};
export const stateLabel = (state: TabState, title: string) => t(STATE[state][1], [title]);

interface RowProps {
  title: string;
  subtitle: string;
  url?: string;
  icon?: ComponentChildren;
  label: string;
  state?: TabState;
  onActivate: () => void;
  /** Buttons shown at the end of the row; clicks inside them do not activate the row. */
  actions?: ComponentChildren;
  selected?: boolean;
  /** A selection checkbox; Shift-click on it or on the row selects a range. */
  check?: { checked: boolean; toggle: (range: boolean) => void; title: string };
  /** Controls shown before the badge, such as the audio button. */
  extra?: ComponentChildren;
  /** Makes the row draggable (onto a workspace in the sidebar). */
  onDragStart?: () => void;
  /** Dragged tabs dropped on this row go before it, when `accept` says they may. */
  drop?: { accept: () => boolean; onDrop: () => void };
  /** The browser tab group holding the tab: a bar of its colour on the left. */
  group?: TabGroup;
}
// The head of a browser tab group in a tab list: its colour, name and tab count. It folds the
// group's rows in this page; "folded" in the browser is shown, not changed.
export function GroupHead({
  group,
  count,
  folded,
  onToggle,
  actions,
  onDragStart,
}: {
  group: TabGroup;
  count: number;
  folded: boolean;
  onToggle: () => void;
  /** Controls for the group (its menus), beside the head. */
  actions?: ComponentChildren;
  /** Makes the head draggable: the whole group goes where it is dropped. */
  onDragStart?: () => void;
}) {
  const name = group.title || t("unnamedGroup");
  return (
    <div class={"group-line g-" + group.color}>
      <button
        type="button"
        class={"group-head g-" + group.color + (folded ? " is-folded" : "")}
        aria-expanded={!folded}
        title={t(folded ? "showGroup" : "hideGroup", [name])}
        onClick={onToggle}
        draggable={!!onDragStart}
        onDragStart={(e) => {
          if (!onDragStart) return;
          e.dataTransfer?.setData("text/plain", name);
          if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
          onDragStart();
        }}
        onDragEnd={() => {
          if (onDragStart) draggedTabs.value = null;
        }}
      >
        <ChevronIcon />
        <span class="tg-name">{name}</span>
        <span class="group-count">
          {t(count === 1 ? "groupTabOne" : "groupTabMany", [String(count)])}
        </span>
        {group.collapsed && <span class="group-note">{t("groupCollapsed")}</span>}
      </button>
      {actions && <span class="group-actions">{actions}</span>}
    </div>
  );
}
// A result, tab or version row. The whole row is the primary control; actions sit inside it.
export function Row({
  title,
  subtitle,
  url,
  icon,
  label,
  state,
  onActivate,
  actions,
  selected,
  check,
  extra,
  onDragStart,
  drop,
  group,
}: RowProps) {
  const [over, setOver] = useState(false);
  const activate = (e: MouseEvent) => {
    const el = e.target as HTMLElement;
    if (el.closest(".row-actions, .check, .row-extra")) return;
    if (check && e.shiftKey) return check.toggle(true);
    onActivate();
  };
  return (
    <div
      class={
        "row" +
        (selected ? " is-selected" : "") +
        (over ? " is-drop-before" : "") +
        (group ? " in-group g-" + group.color : "")
      }
      role="button"
      tabIndex={0}
      title={label}
      aria-label={label}
      draggable={!!onDragStart}
      onDragStart={(e) => {
        if (!onDragStart) return;
        e.dataTransfer?.setData("text/plain", url ?? title);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
        onDragStart();
      }}
      onDragEnd={() => {
        if (onDragStart) draggedTabs.value = null;
      }}
      onDragOver={(e) => {
        if (!drop?.accept()) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        if (!over) setOver(true);
      }}
      onDragLeave={(e) => {
        // Moving onto a child of the row is still over the row.
        if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null))
          setOver(false);
      }}
      onDrop={(e) => {
        setOver(false);
        if (!drop?.accept()) return;
        e.preventDefault();
        drop.onDrop();
        draggedTabs.value = null;
      }}
      onClick={activate}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          if ((e.target as HTMLElement).closest(".row-actions, .check, .row-extra")) return;
          e.preventDefault();
          onActivate();
        }
      }}
    >
      {check && (
        <input
          type="checkbox"
          class="check"
          checked={check.checked}
          aria-label={t("selectItem", [check.title])}
          onClick={(e) => {
            e.stopPropagation();
            check.toggle(e.shiftKey);
          }}
        />
      )}
      <span class="row-icon">{icon ?? (url ? <Favicon url={url} /> : null)}</span>
      <span class="details">
        <strong>{title}</strong>
        <small>{subtitle}</small>
      </span>
      {extra && <span class="row-extra">{extra}</span>}
      {state && <span class={"badge " + state}>{t(STATE[state][0])}</span>}
      {actions && <span class="row-actions">{actions}</span>}
      <span class="arrow" aria-hidden="true">
        <ArrowIcon />
      </span>
    </div>
  );
}
