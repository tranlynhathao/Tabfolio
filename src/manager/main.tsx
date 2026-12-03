import { render } from "preact";
import { useRef } from "preact/hooks";
import { Sidebar } from "./components/Sidebar.tsx";
import { Detail, type DetailHandles } from "./components/Detail.tsx";
import { Dialogs, type DialogHandles } from "./components/Dialogs.tsx";
import { Preview } from "./components/Preview.tsx";
import { api, connect, ownWindow, settings, windows } from "./store.ts";
import { workonaName } from "../workona.ts";
import { newSpace, offerRestore } from "./content.ts";
import { trackTabIcon } from "./tabIcon.ts";

function App() {
  const dialogs = useRef<DialogHandles | null>(null);
  const detail = useRef<DetailHandles | null>(null);
  detail.current = {
    rename: (s) => dialogs.current?.openRename(s),
    remove: (s) => dialogs.current?.openDelete(s),
    saveWindow: (id) => dialogs.current?.openCreate(id),
    closeUnsaved: (id, tabs) => dialogs.current?.openCloseWindow(id, tabs),
  };
  // "Save this window" in a window that is not a workspace yet suggests the name of the window's
  // Workona tab when there is one.
  const own = windows.value.find((w) => w.windowId === ownWindow.value);
  const suggested = own && !own.space ? (workonaName(own.tabs) ?? "") : "";
  return (
    <>
      <Sidebar
        handles={() => detail.current}
        onCreate={() => dialogs.current?.openCreate(undefined, suggested)}
        onImport={() => dialogs.current?.pickFile()}
        onExport={() => dialogs.current?.openExport()}
        onSettings={() => dialogs.current?.openSettings()}
      />
      <Detail handles={() => detail.current} />
      <Preview />
      <Dialogs
        expose={(h) => {
          dialogs.current = h;
        }}
      />
    </>
  );
}
const lang = (
  (globalThis as { browser?: typeof chrome }).browser ?? chrome
).i18n?.getUILanguage?.();
if (lang) document.documentElement.lang = lang;
render(<App />, document.getElementById("app") as HTMLElement);
connect();
trackTabIcon();
// An empty library with a backup in the helper's folder: offer to restore it, once, on the page
// the user is looking at.
void offerRestore();
document.addEventListener("visibilitychange", () => void offerRestore());
// Keyboard shortcuts handled by the worker hand over here: focus the search or start a new
// workspace. Only the page the user is looking at reacts, and only to a recent signal.
async function uiCommand(cmd: unknown) {
  const c = cmd as { name?: string; time?: number; windowId?: number } | undefined;
  if (!c?.name || !c.time || Date.now() - c.time > 4000 || document.visibilityState !== "visible")
    return;
  // Several manager pages can be visible at once (one per window): only the target window's acts.
  const here = await api.tabs.getCurrent().catch(() => undefined);
  if (c.windowId !== undefined && here?.windowId !== c.windowId) return;
  await api.storage.session.remove("uiCommand").catch(() => {});
  if (c.name === "search") {
    const input = document.getElementById("search") as HTMLInputElement | null;
    input?.focus();
    input?.select();
  } else if (c.name === "new-space") void newSpace();
}
api.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes.uiCommand?.newValue) void uiCommand(changes.uiCommand.newValue);
});
api.storage.session
  .get("uiCommand")
  .then((x) => uiCommand(x.uiCommand))
  .catch(() => {});
void settings;
