// Hover intent for the sidebar preview: open after a short pause, close after a grace period,
// and never close while the pointer is inside the panel.
import { signal } from "@preact/signals";

export type PreviewTarget =
  | { kind: "space"; id: string; rect: DOMRect; anchor: HTMLElement }
  | { kind: "window"; windowId: number; rect: DOMRect; anchor: HTMLElement };
export const previewTarget = signal<PreviewTarget | null>(null);
/** Set when the panel was opened from the keyboard, so focus returns to the anchor. */
export const previewFocus = signal(false);

let openTimer: ReturnType<typeof setTimeout> | undefined;
let closeTimer: ReturnType<typeof setTimeout> | undefined;
export const hoverable = () => matchMedia("(hover: hover) and (min-width: 701px)").matches;

export function scheduleOpen(make: () => PreviewTarget) {
  if (!hoverable()) return;
  clearTimeout(closeTimer);
  clearTimeout(openTimer);
  openTimer = setTimeout(() => {
    previewFocus.value = false;
    previewTarget.value = make();
  }, 230);
}
export function openNow(target: PreviewTarget, focus = false) {
  clearTimeout(openTimer);
  clearTimeout(closeTimer);
  previewFocus.value = focus;
  previewTarget.value = target;
}
export function scheduleClose() {
  clearTimeout(openTimer);
  clearTimeout(closeTimer);
  closeTimer = setTimeout(() => {
    previewTarget.value = null;
  }, 200);
}
export function cancelClose() {
  clearTimeout(closeTimer);
}
export function closeNow(returnFocus = false) {
  clearTimeout(openTimer);
  clearTimeout(closeTimer);
  const anchor = previewTarget.value?.anchor;
  previewTarget.value = null;
  if (returnFocus) anchor?.focus();
}
