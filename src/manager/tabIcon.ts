// The manager tab shows which workspace its window holds, as Workona's pinned tab does: the tab
// icon is a circle in the workspace's colour with the first letter of its name, and the tab
// title is the name. A window that holds no workspace keeps the Tabfolio icon and title.
import { effect } from "@preact/signals";
import { letterIcon } from "../letterIcon.ts";
import { ownWindow, windows } from "./store.ts";

const DEFAULT_ICON = "icons/32.png";
function iconLink(): HTMLLinkElement {
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    document.head.append(link);
  }
  return link;
}
/** Keep the tab's icon and title in step with the workspace this window holds. */
export function trackTabIcon() {
  return effect(() => {
    const own = ownWindow.value;
    const space = own === null ? undefined : windows.value.find((w) => w.windowId === own)?.space;
    const title = space ? space.name + " · Tabfolio" : "Tabfolio";
    const href = space ? letterIcon(space.name, space.color) : DEFAULT_ICON;
    if (document.title !== title) document.title = title;
    const link = iconLink();
    if (link.getAttribute("href") !== href) {
      link.type = space ? "image/svg+xml" : "image/png";
      link.setAttribute("href", href);
    }
  });
}
