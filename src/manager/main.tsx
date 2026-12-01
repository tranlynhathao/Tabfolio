import { render } from "preact";
import { useRef } from "preact/hooks";
import { Sidebar } from "./components/Sidebar.tsx";
import { Detail, type DetailHandles } from "./components/Detail.tsx";
import { Dialogs, type DialogHandles } from "./components/Dialogs.tsx";
import { Preview } from "./components/Preview.tsx";
import { connect, settings } from "./store.ts";

function App() {
  const dialogs = useRef<DialogHandles | null>(null);
  const detail = useRef<DetailHandles | null>(null);
  detail.current = {
    rename: (s) => dialogs.current?.openRename(s),
    remove: (s) => dialogs.current?.openDelete(s),
  };
  return (
    <>
      <Sidebar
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
void settings;
