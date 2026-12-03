import { useEffect, useRef, useState } from "preact/hooks";
import { form } from "../ask.ts";
import { deleteTemplate } from "../content.ts";
import { LIMIT_CHOICES, SUSPEND_CHOICES } from "../../messages.ts";
import { readSites, t, type Space } from "../../model.ts";
import {
  closeAnyWindow,
  deleteSpace,
  download,
  importFile,
  load,
  ownWindow,
  rename,
  request,
  run,
  saveSettings,
  selectedId,
  setStatus,
  settings,
  tabCount,
  templates,
  api,
  backupNow,
  checkHelper,
  copyText,
  helperState,
  showBackupFolder,
  backupState,
} from "../store.ts";

export interface DialogHandles {
  /** Save a window as a workspace: this window, or another one by id. */
  openCreate: (windowId?: number, suggested?: string) => void;
  /** Ask before closing a window whose tabs are not saved. */
  openCloseWindow: (windowId: number, tabs: number) => void;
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
  const closer = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState<number | undefined>(undefined);
  const [closingWindow, setClosingWindow] = useState<{ id: number; tabs: number } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [target, setTarget] = useState<Space | null>(null);
  const focusInput = (d: HTMLDialogElement | null) =>
    setTimeout(() => {
      const input = d?.querySelector("input");
      input?.focus();
      input?.select();
    }, 0);
  // Save this window, or another window when an id is given.
  const saveOther = (windowId?: number, suggested = "") => {
    setSaving(windowId === ownWindow.value ? undefined : windowId);
    setName(suggested);
    if (!editor.current?.open) editor.current?.showModal();
    focusInput(editor.current);
  };
  expose({
    openCreate: (windowId, suggested) => saveOther(windowId, suggested),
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
    openSettings: () => {
      prefs.current?.showModal();
      void checkHelper();
    },
    openCloseWindow: (id, tabs) => {
      setClosingWindow({ id, tabs });
      closer.current?.showModal();
    },
  });
  const submitCreate = (e: Event) => {
    e.preventDefault();
    const value = name.trim();
    if (!value) return;
    editor.current?.close();
    void run(async () => {
      const r = await request(
        saving === undefined
          ? { op: "create", name: value }
          : { op: "create", name: value, windowId: saving },
      );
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
          <h2>{saving === undefined ? t("saveWindow") : t("saveAsWorkspace")}</h2>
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
      <dialog id="closeWindow" ref={closer} class="dialog">
        <h2>{t("closeUnsavedTitle")}</h2>
        <p>{closingWindow ? t("closeUnsavedText", [tabCount(closingWindow.tabs)]) : ""}</p>
        <div class="actions">
          <button class="btn" onClick={() => closer.current?.close()}>
            {t("cancel")}
          </button>
          <button
            class="btn"
            onClick={() => {
              closer.current?.close();
              if (closingWindow) saveOther(closingWindow.id);
            }}
          >
            {t("saveAsWorkspace")}
          </button>
          <button
            class="btn btn-danger"
            onClick={() => {
              closer.current?.close();
              if (closingWindow) closeAnyWindow(closingWindow.id);
            }}
          >
            {t("closeWindow")}
          </button>
        </div>
      </dialog>
      <FormDialog />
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
            id="reopenOnStart"
            type="checkbox"
            checked={settings.value.reopenOnStart}
            onChange={(e) =>
              saveSettings({ reopenOnStart: (e.target as HTMLInputElement).checked })
            }
          />
          <span>{t("reopenOnStart")}</span>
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
        <label class="field">
          <span>{t("openModeLabel")}</span>
          <select
            id="openMode"
            value={settings.value.openMode}
            onChange={(e) =>
              saveSettings({
                openMode: (e.target as HTMLSelectElement).value as "window" | "here",
              })
            }
          >
            <option value="window">{t("openModeWindow")}</option>
            <option value="here">{t("openModeHere")}</option>
          </select>
        </label>
        <label class="field">
          <span>{t("suspendLabel")}</span>
          <select
            id="suspendAfter"
            value={String(settings.value.suspendAfter)}
            onChange={(e) =>
              saveSettings({ suspendAfter: Number((e.target as HTMLSelectElement).value) })
            }
          >
            {SUSPEND_CHOICES.map((n) => (
              <option key={n} value={String(n)}>
                {n ? t("suspendAfterMinutes", [String(n)]) : t("suspendOff")}
              </option>
            ))}
          </select>
        </label>
        <label class="field">
          <span>{t("suspendLimitLabel")}</span>
          <select
            id="suspendLimit"
            value={String(settings.value.suspendLimit)}
            onChange={(e) =>
              saveSettings({ suspendLimit: Number((e.target as HTMLSelectElement).value) })
            }
          >
            {LIMIT_CHOICES.map((n) => (
              <option key={n} value={String(n)}>
                {n ? t("suspendLimitN", [String(n)]) : t("limitOff")}
              </option>
            ))}
          </select>
        </label>
        <label class="field">
          <span>{t("neverSuspendLabel")}</span>
          <textarea
            id="neverSuspend"
            rows={3}
            placeholder="mail.google.com&#10;youtube.com"
            value={(settings.value.neverSuspend ?? []).join("\n")}
            onChange={(e) =>
              saveSettings({ neverSuspend: readSites((e.target as HTMLTextAreaElement).value) })
            }
          />
        </label>
        <p class="hint">{t("suspendHint")}</p>
        <h3>{t("backupTitle")}</h3>
        <>
          <label class="toggle">
            <input
              id="backup"
              type="checkbox"
              checked={settings.value.backup}
              onChange={(e) => saveSettings({ backup: (e.target as HTMLInputElement).checked })}
            />
            <span>{t("backupToggle")}</span>
          </label>
          <BackupStatus />
          <div class="row-buttons">
            <button id="backupNow" class="btn btn-small" onClick={backupNow}>
              {t("backupNow")}
            </button>
            <button
              id="backupShow"
              class="btn btn-small"
              disabled={helperState.value?.installed !== true}
              onClick={showBackupFolder}
            >
              {t("backupShow")}
            </button>
          </div>
          <HelperSetup />
          <p class="hint">{t("backupHint")}</p>
        </>
        <h3>{t("shortcuts")}</h3>
        <ul class="shortcuts">
          <li>
            <kbd>⌥ T</kbd> {t("cmdToggle")}
          </li>
          <li>
            <kbd>⌥ S</kbd> {t("cmdSearch")}
          </li>
          <li>
            <kbd>⌥ A</kbd> {t("cmdSwitch")}
          </li>
          <li>
            <kbd>⌥ D</kbd> {t("cmdSaveTab")}
          </li>
          <li>
            <kbd>—</kbd> {t("cmdQuickTask")} ({t("shortcutUnset")})
          </li>
          <li>
            <kbd>—</kbd> {t("cmdClose")} ({t("shortcutUnset")})
          </li>
          <li>
            <kbd>/</kbd> {t("searchLabel")}
          </li>
        </ul>
        <button
          class="btn btn-small"
          onClick={() => void api.tabs.create({ url: "chrome://extensions/shortcuts" })}
        >
          {t("changeShortcuts")}
        </button>
        {templates.value.length > 0 && (
          <>
            <h3>{t("templates")}</h3>
            <ul class="templates">
              {templates.value.map((x) => (
                <li key={x.id}>
                  <span>{x.name}</span>
                  <small class="muted">
                    {tabCount(x.tabs.length)} ·{" "}
                    {t("resourceCount", [
                      String(x.resources.reduce((n, sec) => n + sec.items.length, 0)),
                    ])}
                  </small>
                  <button
                    class="btn btn-ghost btn-small danger"
                    onClick={() => void deleteTemplate(x.id)}
                  >
                    {t("delete")}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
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

// The dialog behind `ask()`: text, long text, choice and checklist fields.
function FormDialog() {
  const spec = form.value;
  const ref = useRef<HTMLDialogElement>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (spec) {
      setValues(Object.fromEntries(spec.fields.map((f) => [f.name, f.value ?? ""])));
      if (!d.open) d.showModal();
      setTimeout(() => {
        const first = d.querySelector<HTMLElement>("input:not([type=checkbox]), textarea, select");
        first?.focus();
        if (first instanceof HTMLInputElement) first.select();
      }, 0);
    } else if (d.open) d.close();
  }, [spec]);
  const finish = (result: Record<string, string> | null) => {
    const current = form.value;
    form.value = null;
    current?.resolve(result);
  };
  const set = (name: string, value: string) => setValues((v) => ({ ...v, [name]: value }));
  return (
    <dialog
      id="ask"
      ref={ref}
      class="dialog"
      onCancel={(e) => {
        e.preventDefault();
        finish(null);
      }}
    >
      {spec && (
        <form
          method="dialog"
          onSubmit={(e) => {
            e.preventDefault();
            for (const f of spec.fields) if (f.required && !(values[f.name] ?? "").trim()) return;
            finish(
              Object.fromEntries(
                spec.fields.map((f) => [
                  f.name,
                  f.type === "textarea" || f.type === "checks"
                    ? (values[f.name] ?? "")
                    : (values[f.name] ?? "").trim(),
                ]),
              ),
            );
          }}
        >
          <h2>{spec.title}</h2>
          {spec.text && <p>{spec.text}</p>}
          {spec.fields.map((f) => {
            const id = "ask-" + f.name;
            if (f.type === "checks") {
              const chosen = new Set((values[f.name] ?? "").split("\n").filter(Boolean));
              return (
                <fieldset key={f.name} class="checks">
                  <legend>{f.label}</legend>
                  <div class="checks-list">
                    {f.options?.map((o) => (
                      <label key={o.value} class="check-line">
                        <input
                          type="checkbox"
                          checked={chosen.has(o.value)}
                          onChange={(e) => {
                            if ((e.target as HTMLInputElement).checked) chosen.add(o.value);
                            else chosen.delete(o.value);
                            set(f.name, [...chosen].join("\n"));
                          }}
                        />
                        <span class="check-text">
                          <span>{o.label}</span>
                          {o.hint && <small>{o.hint}</small>}
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              );
            }
            return (
              <div key={f.name} class="field">
                <label for={id}>{f.label}</label>
                {f.type === "textarea" ? (
                  <textarea
                    id={id}
                    rows={4}
                    value={values[f.name] ?? ""}
                    placeholder={f.placeholder}
                    onInput={(e) => set(f.name, (e.target as HTMLTextAreaElement).value)}
                  />
                ) : f.type === "select" ? (
                  <select
                    id={id}
                    value={values[f.name] ?? ""}
                    onChange={(e) => set(f.name, (e.target as HTMLSelectElement).value)}
                  >
                    {f.options?.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                ) : f.type === "date" ? (
                  <input
                    id={id}
                    type="date"
                    value={values[f.name] ?? ""}
                    onInput={(e) => set(f.name, (e.target as HTMLInputElement).value)}
                  />
                ) : (
                  <input
                    id={id}
                    type="text"
                    inputMode={f.type === "url" ? "url" : undefined}
                    maxLength={f.type === "url" ? 4000 : 200}
                    required={f.required}
                    value={values[f.name] ?? ""}
                    placeholder={f.placeholder}
                    autocomplete="off"
                    onInput={(e) => set(f.name, (e.target as HTMLInputElement).value)}
                  />
                )}
              </div>
            );
          })}
          <div class="actions">
            <button type="button" class="btn" onClick={() => finish(null)}>
              {t("cancel")}
            </button>
            <button class={"btn " + (spec.danger ? "btn-danger" : "btn-primary")} type="submit">
              {spec.submit}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}

// Without the helper nothing is written: say so, with the one command that installs it.
function HelperSetup() {
  const h = helperState.value;
  if (!h || h.installed) return null;
  const command = "npm run helper -- install --id " + api.runtime.id;
  return (
    <div id="helperSetup" class="helper-setup">
      <p class="hint">{t("backupHelperHint")}</p>
      <code>{command}</code>
      <button class="btn btn-small" onClick={() => void copyText(command)}>
        {t("backupHelperCopy")}
      </button>
    </div>
  );
}
// The last automatic backup: when, how much, where, or why it failed.
function BackupStatus() {
  const b = backupState.value;
  if (!b || !b.time)
    return (
      <>
        <p id="backupStatus" class="hint">
          {t("backupNever")}
        </p>
        {b?.error && !b.missing && <p class="hint error">{t("backupFailed", [b.error])}</p>}
      </>
    );
  const when = new Date(b.time).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (
    <>
      <p id="backupStatus" class="hint">
        {t("backupLast", [when, String(b.spaces), String(b.tabs)])}
        {b.folder && <span class="backup-folder"> {t("backupFolder", [b.folder])}</span>}
      </p>
      {b.error && !b.missing && <p class="hint error">{t("backupFailed", [b.error])}</p>}
    </>
  );
}
