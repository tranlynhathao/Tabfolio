import type { ComponentChildren } from "preact";
import { Favicon } from "./Favicon.tsx";
import { ArrowIcon } from "./Icons.tsx";
import { t } from "../../model.ts";
import type { TabState } from "../live.ts";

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
}: RowProps) {
  const activate = (e: Event) => {
    const el = e.target as HTMLElement;
    if (el.closest(".row-actions")) return;
    onActivate();
  };
  return (
    <div
      class={"row" + (selected ? " is-selected" : "")}
      role="button"
      tabIndex={0}
      title={label}
      aria-label={label}
      onClick={activate}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          if ((e.target as HTMLElement).closest(".row-actions")) return;
          e.preventDefault();
          onActivate();
        }
      }}
    >
      <span class="row-icon">{icon ?? (url ? <Favicon url={url} /> : null)}</span>
      <span class="details">
        <strong>{title}</strong>
        <small>{subtitle}</small>
      </span>
      {state && <span class={"badge " + state}>{t(STATE[state][0])}</span>}
      {actions && <span class="row-actions">{actions}</span>}
      <span class="arrow" aria-hidden="true">
        <ArrowIcon />
      </span>
    </div>
  );
}
