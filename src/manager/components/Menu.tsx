import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { MoreIcon } from "./Icons.tsx";

interface Props {
  label: string;
  children: ComponentChildren;
  /** The trigger's content; three dots by default. */
  icon?: ComponentChildren;
  /** Extra classes for the trigger button. */
  buttonClass?: string;
  /** Called with the open state, so a hover row can stay revealed while its menu is open. */
  onToggle?: (open: boolean) => void;
}
// A button that opens a small action menu; closes on outside click, Escape, scroll or resize.
// The panel is fixed to the viewport so scrolling lists never clip it, and opens upwards when
// there is no room below.
export function Menu({
  label,
  children,
  icon,
  buttonClass = "btn btn-icon-only",
  onToggle,
}: Props) {
  const [open, setOpenState] = useState(false);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const setOpen = (next: boolean) => {
    setOpenState(next);
    onToggle?.(next);
  };
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    const scroll = (e: Event) => {
      if (!panel.current?.contains(e.target as Node)) setOpen(false);
    };
    const resize = () => setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key);
    document.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", resize);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", key);
      document.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", resize);
    };
  }, [open]);
  useLayoutEffect(() => {
    if (!open || !trigger.current || !panel.current) return;
    const b = trigger.current.getBoundingClientRect();
    const h = panel.current.offsetHeight;
    const w = panel.current.offsetWidth;
    const below = b.bottom + 6;
    const top = below + h > innerHeight - 8 ? Math.max(8, b.top - 6 - h) : below;
    // Right-aligned to the trigger, or left-aligned when that would leave the viewport.
    const left = b.right - w >= 8 ? b.right - w : Math.min(b.left, innerWidth - w - 8);
    setPlace({ top, left: Math.max(8, left) });
  }, [open]);
  // Focus the first item once the panel is placed, without scrolling the list behind it.
  useEffect(() => {
    if (!place) return;
    panel.current
      ?.querySelector<HTMLElement>("[role=menuitem]:not(:disabled)")
      ?.focus({ preventScroll: true });
  }, [place]);
  return (
    <div class="menu" ref={root}>
      <button
        ref={trigger}
        class={buttonClass}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={(e) => {
          e.stopPropagation();
          setPlace(null);
          setOpen(!open);
        }}
      >
        {icon ?? <MoreIcon />}
      </button>
      {open && (
        <div
          class="menu-panel"
          role="menu"
          ref={panel}
          style={
            place
              ? { top: place.top + "px", left: place.left + "px" }
              : { visibility: "hidden", top: "0", left: "0" }
          }
          onClick={(e) => {
            e.stopPropagation();
            if ((e.target as HTMLElement).closest("[role=menuitem]")) setOpen(false);
          }}
          onKeyDown={(e) => {
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            e.preventDefault();
            const items = [
              ...(panel.current?.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)") ??
                []),
            ];
            const at = items.indexOf(document.activeElement as HTMLElement);
            const next = (at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
            items[next]?.focus();
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}
/** A thin rule between groups of menu items. */
export const MenuSep = () => <div class="menu-sep" role="separator" />;
/** A small heading inside a menu. */
export const MenuLabel = ({ children }: { children: ComponentChildren }) => (
  <div class="menu-label" role="presentation">
    {children}
  </div>
);
