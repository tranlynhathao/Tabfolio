import { useEffect, useRef, useState } from "preact/hooks";
import { form } from "../ask.ts";
import { deleteTemplate } from "../content.ts";
import { LIMIT_CHOICES, SUSPEND_CHOICES, type SavedRecord } from "../../messages.ts";
import { SAVE_FORMATS, type SaveFormat } from "../../capture/save.ts";
import { PAPERS, type Paper } from "../../capture/pdf.ts";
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
  const pane = useRef<HTMLDivElement>(null);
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
      <dialog id="prefs" ref={prefs} class="dialog settings" aria-labelledby="prefsTitle">
        <header class="settings-head">
          <h2 id="prefsTitle">{t("settings")}</h2>
          <button class="btn btn-primary" onClick={() => prefs.current?.close()}>
            {t("done")}
          </button>
        </header>
        <div class="settings-body">
          <SettingsNav pane={pane} />
          <div class="settings-pane" ref={pane}>
            <section id="set-general" class="set-section">
              <h3>{t("setGeneral")}</h3>
              <div class="set-card">
                <Switch
                  checked={settings.value.preferExisting}
                  onChange={(v) => saveSettings({ preferExisting: v })}
                  label={t("preferExisting")}
                />
                <Switch
                  id="reopenOnStart"
                  checked={settings.value.reopenOnStart}
                  onChange={(v) => saveSettings({ reopenOnStart: v })}
                  label={t("reopenOnStart")}
                />
                <Switch
                  checked={settings.value.eagerDefault}
                  onChange={(v) => saveSettings({ eagerDefault: v })}
                  label={t("eagerDefault")}
                />
                <Switch
                  checked={settings.value.autoLink}
                  onChange={(v) => saveSettings({ autoLink: v })}
                  label={t("autoLink")}
                />
                <Switch
                  id="agentListen"
                  checked={settings.value.agentListen}
                  onChange={(v) => saveSettings({ agentListen: v })}
                  label={t("agentListen")}
                />
                <label class="set-row">
                  <span class="set-label">{t("openModeLabel")}</span>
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
              </div>
              <p class="set-note">{t("settingsHint")}</p>
            </section>
            <section id="set-tabs" class="set-section">
              <h3>{t("setTabs")}</h3>
              <div class="set-card">
                <label class="set-row">
                  <span class="set-label">{t("suspendLabel")}</span>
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
                <label class="set-row">
                  <span class="set-label">{t("suspendLimitLabel")}</span>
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
                <label class="set-row set-row-stack">
                  <span class="set-label">{t("neverSuspendLabel")}</span>
                  <textarea
                    id="neverSuspend"
                    rows={3}
                    placeholder="mail.google.com&#10;youtube.com"
                    value={(settings.value.neverSuspend ?? []).join("\n")}
                    onChange={(e) =>
                      saveSettings({
                        neverSuspend: readSites((e.target as HTMLTextAreaElement).value),
                      })
                    }
                  />
                </label>
              </div>
              <p class="set-note">{t("suspendHint")}</p>
            </section>
            <section id="set-backup" class="set-section">
              <h3>{t("backupTitle")}</h3>
              <div class="set-card">
                <Switch
                  id="backup"
                  checked={settings.value.backup}
                  onChange={(v) => saveSettings({ backup: v })}
                  label={t("backupToggle")}
                />
                <div class="set-row set-row-stack">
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
                </div>
              </div>
              <p class="set-note">{t("backupHint")}</p>
            </section>
            <section id="set-save" class="set-section">
              <h3>{t("saveTitle")}</h3>
              <div class="set-card">
                <div class="set-row">
                  <span class="set-label">{t("saveDefaultFormats")}</span>
                  <span class="chip-row" role="group" aria-label={t("saveDefaultFormats")}>
                    {SAVE_FORMATS.map((f) => {
                      const on = (settings.value.saveFormats ?? []).includes(f);
                      return (
                        <label key={f} class={"chip" + (on ? " is-on" : "")}>
                          <input
                            type="checkbox"
                            id={"saveFormat-" + f}
                            checked={on}
                            onChange={(e) => {
                              const want = (e.target as HTMLInputElement).checked;
                              const next = SAVE_FORMATS.filter((x: SaveFormat) =>
                                x === f ? want : (settings.value.saveFormats ?? []).includes(x),
                              );
                              if (next.length) saveSettings({ saveFormats: next });
                              else (e.target as HTMLInputElement).checked = true;
                            }}
                          />
                          {t("fmt_" + f)}
                        </label>
                      );
                    })}
                  </span>
                </div>
                <label class="set-row">
                  <span class="set-label">{t("savePaperLabel")}</span>
                  <select
                    id="savePaper"
                    value={settings.value.savePaper ?? "long"}
                    onChange={(e) =>
                      saveSettings({ savePaper: (e.target as HTMLSelectElement).value as Paper })
                    }
                  >
                    {PAPERS.map((x) => (
                      <option key={x} value={x}>
                        {t("paper_" + x)}
                      </option>
                    ))}
                  </select>
                </label>
                <Switch
                  id="saveScroll"
                  checked={settings.value.saveScroll ?? true}
                  onChange={(v) => saveSettings({ saveScroll: v })}
                  label={t("saveScrollToggle")}
                />
                <Switch
                  id="saveFolders"
                  checked={settings.value.saveFolders ?? true}
                  onChange={(v) => saveSettings({ saveFolders: v })}
                  label={t("saveFoldersToggle")}
                />
                <SavedList />
              </div>
              <p class="set-note">{t("savePagesHint")}</p>
            </section>
            <section id="set-keys" class="set-section">
              <h3>{t("shortcuts")}</h3>
              <div class="set-card">
                <ul class="shortcuts">
                  {(
                    [
                      ["⌥ T", t("cmdToggle")],
                      ["⌥ F", t("cmdSearch")],
                      ["⌥ E", t("cmdSwitch")],
                      ["⌥ W", t("cmdSaveTab")],
                      ["—", t("cmdQuickTask") + " (" + t("shortcutUnset") + ")"],
                      ["—", t("cmdSavePage") + " (" + t("shortcutUnset") + ")"],
                      ["—", t("cmdClose") + " (" + t("shortcutUnset") + ")"],
                      ["/", t("searchLabel")],
                    ] as const
                  ).map(([key, what]) => (
                    <li key={what}>
                      <kbd>{key}</kbd>
                      <span>{what}</span>
                    </li>
                  ))}
                </ul>
                <div class="set-row">
                  <button
                    class="btn btn-small"
                    onClick={() => void api.tabs.create({ url: "chrome://extensions/shortcuts" })}
                  >
                    {t("changeShortcuts")}
                  </button>
                </div>
              </div>
            </section>
            {templates.value.length > 0 && (
              <section id="set-templates" class="set-section">
                <h3>{t("templates")}</h3>
                <div class="set-card">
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
                </div>
              </section>
            )}
          </div>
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
// One settings line: the text on the left, a switch on the right; the whole row toggles it.
function Switch(props: {
  id?: string;
  checked: boolean;
  label: string;
  onChange: (on: boolean) => void;
}) {
  return (
    <label class="set-row set-switch">
      <span class="set-label">{props.label}</span>
      <input
        id={props.id}
        type="checkbox"
        role="switch"
        checked={props.checked}
        onChange={(e) => props.onChange((e.target as HTMLInputElement).checked)}
      />
    </label>
  );
}
// Pages saved as files, newest first: open a file or show it in its folder. The list is kept by
// the worker; files deleted or moved since cannot be opened from here.
function SavedList() {
  const [list, setList] = useState<SavedRecord[]>([]);
  useEffect(() => {
    const read = () =>
      void api.storage.local
        .get("savedPages")
        .then((d) => setList((d.savedPages as SavedRecord[] | undefined) ?? []));
    read();
    const on = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "local" && c.savedPages) read();
    };
    api.storage.onChanged.addListener(on);
    return () => api.storage.onChanged.removeListener(on);
  }, []);
  if (!list.length) return <p class="set-row saved-empty">{t("savedNone")}</p>;
  const ext = (path: string) => (/\.([a-z0-9]+)$/i.exec(path)?.[1] ?? "").toUpperCase();
  const open = (id: number) => {
    try {
      api.downloads.open(id);
    } catch (e) {
      setStatus(t("savedGone") + " " + (e as Error).message, true);
    }
  };
  return (
    <div class="set-row set-row-stack">
      <span class="set-label">{t("savedRecent")}</span>
      <ul id="savedPages" class="saved-list">
        {list.slice(0, 30).map((r) => (
          <li key={r.time + r.url}>
            <a href={r.url} target="_blank" rel="noreferrer" class="saved-title" title={r.url}>
              {(r.selection ? "✂ " : "") + (r.title || r.url)}
            </a>
            <span class="saved-time">{new Date(r.time).toLocaleString()}</span>
            <span class="row-buttons">
              {r.downloads.map((id, i) => (
                <button key={id} class="btn btn-small" title={r.files[i]} onClick={() => open(id)}>
                  {ext(r.files[i] ?? "") || t("open")}
                </button>
              ))}
              {r.downloads.length > 0 && (
                <button
                  class="btn btn-small"
                  title={r.files[0]}
                  onClick={() => api.downloads.show(r.downloads[0])}
                >
                  {t("savedShow")}
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
      <div class="row-buttons">
        <button
          class="btn btn-small"
          onClick={() => void api.storage.local.set({ savedPages: [] })}
        >
          {t("savedClear")}
        </button>
      </div>
    </div>
  );
}
// The section list beside the settings: a click scrolls the pane there, and the section in view
// is marked while scrolling.
function SettingsNav({ pane }: { pane: { current: HTMLDivElement | null } }) {
  const [active, setActive] = useState("set-general");
  const items: [string, string][] = [
    ["set-general", t("setGeneral")],
    ["set-tabs", t("setTabs")],
    ["set-backup", t("backupTitle")],
    ["set-save", t("saveTitle")],
    ["set-keys", t("shortcuts")],
  ];
  if (templates.value.length > 0) items.push(["set-templates", t("templates")]);
  useEffect(() => {
    const el = pane.current;
    if (!el) return;
    const onScroll = () => {
      const top = el.getBoundingClientRect().top;
      let current = items[0][0];
      for (const [id] of items) {
        const s = el.querySelector<HTMLElement>("#" + id);
        if (s && s.getBoundingClientRect().top - top < 80) current = id;
      }
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 4) current = items.at(-1)![0];
      setActive(current);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  });
  return (
    <nav class="settings-nav" aria-label={t("settings")}>
      {items.map(([id, label]) => (
        <button
          key={id}
          type="button"
          class={"settings-nav-item" + (active === id ? " is-active" : "")}
          aria-current={active === id ? "true" : undefined}
          onClick={() => {
            setActive(id);
            pane.current
              ?.querySelector<HTMLElement>("#" + id)
              ?.scrollIntoView({ behavior: "smooth", block: "start" });
          }}
        >
          {label}
        </button>
      ))}
    </nav>
  );
}
function HelperSetup() {
  const h = helperState.value;
  if (!h || h.installed) return null;
  const command = "npm run helper -- install --id " + api.runtime.id;
  return (
    <div id="helperSetup" class="helper-setup">
      <p class="hint">{t("backupHelperHint")}</p>
      {h.error && <p class="hint error">{h.error}</p>}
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
