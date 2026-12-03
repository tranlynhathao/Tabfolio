import { render } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { Sidebar } from "./components/Sidebar.tsx";
import { Detail, type DetailHandles } from "./components/Detail.tsx";
import { Dialogs, type DialogHandles } from "./components/Dialogs.tsx";
import { Preview } from "./components/Preview.tsx";
import { api, askSave, connect, ownWindow, settings, windows } from "./store.ts";
import { workonaName } from "../workona.ts";
import { newSpace } from "./content.ts";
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
  // ⌥T in a window that is not a workspace yet: "Save as workspace", named after the window's
  // Workona tab when there is one.
  const own = windows.value.find((w) => w.windowId === ownWindow.value);
  const wanted = askSave.value;
  useEffect(() => {
    if (!wanted || !own) return;
    askSave.value = false;
    if (!own.space && own.entries.length)
      dialogs.current?.openCreate(undefined, workonaName(own.tabs) ?? "");
  }, [wanted, own]);
  return (
    <>
      <Sidebar
        handles={() => detail.current}
        onCreate={() => dialogs.current?.openCreate()}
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
  else if (c.name === "save-window") askSave.value = true;
}
api.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes.uiCommand?.newValue) void uiCommand(changes.uiCommand.newValue);
});
api.storage.session
  .get("uiCommand")
  .then((x) => uiCommand(x.uiCommand))
  .catch(() => {});
void settings;
