// Placeholder for a saved page that has not been loaded. It makes no network request and
// replaces itself with the real page when its tab becomes the selected tab.
import { parseLazy, t, localize } from "../model.ts";

const api: typeof chrome = (globalThis as { browser?: typeof chrome }).browser ?? chrome;
const base = api.runtime.getURL("lazy.html");
const target = parseLazy(base, location.href);
localize(document);
const $ = (id: string) => document.getElementById(id) as HTMLElement;
let gone = false,
  leaving = false,
  me: chrome.tabs.Tab | null = null;
addEventListener("beforeunload", () => {
  leaving = true;
});
function go() {
  if (gone || !target) return;
  gone = true;
  // Replace, so Back does not return to the placeholder.
  location.replace(target.url);
  // A host that refuses to navigate an extension page to the web never starts leaving;
  // then the tabs API loads the page instead.
  setTimeout(() => {
    if (!leaving && me?.id !== undefined)
      api.tabs.update(me.id, { url: target.url }).catch(() => {});
  }, 500);
}
if (!target) {
  $("title").textContent = t("badPlaceholder");
  $("load").hidden = true;
} else {
  document.title = target.title;
  $("title").textContent = target.title;
  $("host").textContent = new URL(target.url).hostname;
  $("load").onclick = go;
  api.tabs.getCurrent().then(
    (tab) => {
      if (!tab) return;
      me = tab;
      api.tabs.onActivated.addListener((e) => {
        if (e.tabId === me?.id) go();
      });
      if (me.active) go();
    },
    () => {},
  );
}
