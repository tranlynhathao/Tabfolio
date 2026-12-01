import { useRef, useState } from "preact/hooks";
import { t, type Space } from "../../model.ts";
import {
  deleteSpace,
  download,
  importFile,
  load,
  rename,
  request,
  run,
  saveSettings,
  selectedId,
  setStatus,
  settings,
} from "../store.ts";

export interface DialogHandles {
  openCreate: () => void;
  openExport: () => void;
  pickFile: () => void;
  openRename: (s: Space) => void;
  openDelete: (s: Space) => void;
  openSettings: () => void;
}
// Native dialogs: save the window, export, rename, confirm delete, settings, and the hidden
// file input for imports.
export function Dialogs({ expose }: { expose: (h: DialogHandles) => void }) {
  const editor = useRef<HTMLDialogElement>(null);
  const formats = useRef<HTMLDialogElement>(null);
  const renamer = useRef<HTMLDialogElement>(null);
  const confirm = useRef<HTMLDialogElement>(null);
  const prefs = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [target, setTarget] = useState<Space | null>(null);
  const focusInput = (d: HTMLDialogElement | null) =>
    setTimeout(() => {
      const input = d?.querySelector("input");
      input?.focus();
      input?.select();
    }, 0);
  expose({
    openCreate: () => {
      setName("");
      editor.current?.showModal();
      focusInput(editor.current);
    },
    openExport: () => formats.current?.showModal(),
    pickFile: () => file.current?.click(),
    openRename: (s) => {
      setTarget(s);
      setName(s.name);
      renamer.current?.showModal();
      focusInput(renamer.current);
    },
    openDelete: (s) => {
      setTarget(s);
      confirm.current?.showModal();
    },
    openSettings: () => prefs.current?.showModal(),
  });
  const submitCreate = (e: Event) => {
    e.preventDefault();
    const value = name.trim();
    if (!value) return;
    editor.current?.close();
    void run(async () => {
      const r = await request({ op: "create", name: value });
      selectedId.value = r.id;
      await load();
      setStatus(t("windowSaved"));
    });
  };
  const submitRename = (e: Event) => {
    e.preventDefault();
    const value = name.trim();
    if (!value || !target) return;
    renamer.current?.close();
    rename(target, value);
  };
  return (
    <>
      <dialog id="editor" ref={editor} class="dialog">
        <form method="dialog" id="editForm" onSubmit={submitCreate}>
          <h2>{t("saveWindow")}</h2>
          <label for="spaceName">{t("workspaceName")}</label>
          <input
            id="spaceName"
            maxLength={100}
            placeholder={t("namePlaceholder")}
            required
            value={name}
            onInput={(e) => setName((e.target as HTMLInputElement).value)}
            autocomplete="off"
          />
          <p>{t("saveHint")}</p>
          <div class="actions">
            <button type="button" class="btn" onClick={() => editor.current?.close()}>
              {t("cancel")}
            </button>
            <button class="btn btn-primary" type="submit">
              {t("saveWorkspace")}
            </button>
          </div>
        </form>
      </dialog>
      <dialog id="renamer" ref={renamer} class="dialog">
        <form method="dialog" onSubmit={submitRename}>
          <h2>{t("renameTitle")}</h2>
          <label for="newName">{t("newName")}</label>
          <input
            id="newName"
            maxLength={100}
            required
            value={name}
            onInput={(e) => setName((e.target as HTMLInputElement).value)}
            autocomplete="off"
          />
          <div class="actions">
            <button type="button" class="btn" onClick={() => renamer.current?.close()}>
              {t("cancel")}
            </button>
            <button class="btn btn-primary" type="submit">
              {t("rename")}
            </button>
          </div>
        </form>
      </dialog>
      <dialog id="confirm" ref={confirm} class="dialog">
        <h2>{t("deleteWorkspace")}</h2>
        <p>{target ? t("deleteConfirm", [target.name]) : ""}</p>
        <div class="actions">
          <button class="btn" onClick={() => confirm.current?.close()}>
            {t("cancel")}
          </button>
          <button
            class="btn btn-danger"
            onClick={() => {
              confirm.current?.close();
              if (target) deleteSpace(target);
            }}
          >
            {t("delete")}
          </button>
        </div>
      </dialog>
      <dialog id="prefs" ref={prefs} class="dialog">
        <h2>{t("settings")}</h2>
        <label class="toggle">
          <input
            type="checkbox"
            checked={settings.value.preferExisting}
            onChange={(e) =>
              saveSettings({ preferExisting: (e.target as HTMLInputElement).checked })
            }
          />
          <span>{t("preferExisting")}</span>
        </label>
        <label class="toggle">
          <input
            type="checkbox"
            checked={settings.value.eagerDefault}
            onChange={(e) => saveSettings({ eagerDefault: (e.target as HTMLInputElement).checked })}
          />
          <span>{t("eagerDefault")}</span>
        </label>
        <label class="toggle">
          <input
            type="checkbox"
            checked={settings.value.autoLink}
            onChange={(e) => saveSettings({ autoLink: (e.target as HTMLInputElement).checked })}
          />
          <span>{t("autoLink")}</span>
        </label>
        <p>{t("settingsHint")}</p>
        <div class="actions">
          <button class="btn btn-primary" onClick={() => prefs.current?.close()}>
            {t("done")}
          </button>
        </div>
      </dialog>
      <dialog id="formats" ref={formats} class="dialog">
        <h2>{t("exportBackup")}</h2>
        <p>{t("exportHint")}</p>
        <div class="actions">
          <button class="btn" onClick={() => formats.current?.close()}>
            {t("cancel")}
          </button>
          <button
            class="btn"
            onClick={() => {
              formats.current?.close();
              download("html");
            }}
          >
            HTML
          </button>
          <button
            class="btn btn-primary"
            onClick={() => {
              formats.current?.close();
              download("json");
            }}
          >
            JSON
          </button>
        </div>
      </dialog>
      <input
        type="file"
        id="file"
        ref={file}
        accept=".json,.html,.htm"
        hidden
        onChange={() => {
          const f = file.current?.files?.[0];
          if (file.current) file.current.value = "";
          if (f) void run(() => importFile(f));
        }}
      />
    </>
  );
}
