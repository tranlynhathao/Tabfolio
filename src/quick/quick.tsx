// The quick panel, opened by ⌥W over the page in view, as Workona's toolbar popup is: save the
// tab as a resource of a workspace or move it there, add a task with the page attached, and
// suspend tabs. It closes itself after each action.
import { render } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  entry,
  isoDay,
  localize,
  onSites,
  readSites,
  readTasks,
  siteOf,
  t,
  type Space,
  type Tab,
  type Task,
} from "../model.ts";
import {
  DEFAULT_SETTINGS,
  type Reply,
  type Request,
  type ResultOf,
  type Settings,
} from "../messages.ts";
import { Favicon } from "../manager/components/Favicon.tsx";

const api: typeof chrome = (globalThis as { browser?: typeof chrome }).browser ?? chrome;
const home = api.runtime.getURL("workspace.html");
const lazyBase = api.runtime.getURL("lazy.html");
const params = new URLSearchParams(location.search);
const tabId = Number(params.get("tab"));
type Mode = "save" | "task" | "sleep";

async function request<R extends Request>(message: R): Promise<ResultOf<R>> {
  const result = (await api.runtime.sendMessage(message)) as Reply<ResultOf<R>> | undefined;
  if (!result?.ok) throw Error((result as { error?: string } | undefined)?.error || t("noReply"));
  return result.value;
}
const done = () => setTimeout(() => window.close(), 700);

interface State {
  tab: chrome.tabs.Tab;
  page: Tab;
  spaces: Space[];
  /** The workspace of the tab's window, if any. */
  here: Space | undefined;
  tasks: Task[];
  settings: Settings;
}
async function loadState(): Promise<State | null> {
  const tab = await api.tabs.get(tabId).catch(() => null);
  const page = tab ? entry(tab, lazyBase) : null;
  if (!tab || !page) return null;
  const data = await api.storage.local.get(["spaces", "tasks", "settings"]);
  const spaces = ((data.spaces as Space[] | undefined) ?? []).filter((s) => !s.archived);
  const inWindow = await api.tabs.query({ windowId: tab.windowId });
  const anchors = inWindow.filter((x) => (x.pendingUrl || x.url || "").startsWith(home + "#"));
  const id =
    anchors.length === 1 ? (anchors[0].pendingUrl || anchors[0].url || "").split("#")[1] : "";
  return {
    tab,
    page,
    spaces,
    here: spaces.find((s) => s.id === id),
    tasks: readTasks(data.tasks),
    settings: {
      ...DEFAULT_SETTINGS,
      ...((data.settings as Partial<Settings> | undefined) ?? {}),
    },
  };
}

function Quick({ state, start }: { state: State; start: Mode }) {
  const [mode, setMode] = useState<Mode>(start);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const act = (f: () => Promise<string>) =>
    f().then(
      (text) => {
        setMessage({ text });
        done();
      },
      (e: Error) => setMessage({ text: e.message, error: true }),
    );
  return (
    <main class="quick">
      <header class="quick-head">
        <Favicon url={state.page.url} />
        <div>
          <strong>{state.page.title}</strong>
          <small>{siteOf(state.page.url)}</small>
        </div>
      </header>
      <nav class="quick-modes" role="tablist">
        {(["save", "task", "sleep"] as const).map((m) => (
          <button
            key={m}
            role="tab"
            id={"quick-" + m}
            aria-selected={mode === m}
            onClick={() => setMode(m)}
          >
            {t("quick_" + m)}
          </button>
        ))}
      </nav>
      {mode === "save" && <SaveTab state={state} act={act} />}
      {mode === "task" && <AddTask state={state} act={act} />}
      {mode === "sleep" && <Sleep state={state} act={act} />}
      {message && (
        <p id="quickStatus" class={"quick-status" + (message.error ? " error" : "")}>
          {message.text}
        </p>
      )}
    </main>
  );
}
type Act = (f: () => Promise<string>) => void;

// Pick a workspace by typing part of its name; the window's own comes first.
function SaveTab({ state, act }: { state: State; act: Act }) {
  const [q, setQ] = useState("");
  const ordered = useMemo(
    () => [...(state.here ? [state.here] : []), ...state.spaces.filter((s) => s !== state.here)],
    [state],
  );
  const shown = ordered.filter((s) => s.name.toLowerCase().includes(q.trim().toLowerCase()));
  const [picked, setPicked] = useState<string | undefined>(ordered[0]?.id);
  const target = shown.find((s) => s.id === picked) ?? shown[0];
  const [section, setSection] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  if (!state.spaces.length) return <p class="hint">{t("quickNoSpaces")}</p>;
  const save = () =>
    target &&
    act(async () => {
      const r = await request({
        op: "saveTab",
        tabId,
        id: target.id,
        section: section || undefined,
      });
      return t(r.added ? "quickSaved" : "quickAlreadySaved", [target.name]);
    });
  const move = () =>
    target &&
    act(async () => {
      await request({ op: "moveTab", from: { tabId }, to: { id: target.id } });
      return t("moved", [state.page.title, target.name]);
    });
  return (
    <form
      class="quick-form"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <input
        ref={input}
        id="quickSpace"
        type="search"
        placeholder={t("quickFindSpace")}
        aria-label={t("quickFindSpace")}
        value={q}
        autocomplete="off"
        onInput={(e) => setQ((e.target as HTMLInputElement).value)}
        onKeyDown={(e) => {
          const i = shown.findIndex((s) => s.id === target?.id);
          if (e.key === "ArrowDown" && shown[i + 1]) {
            e.preventDefault();
            setPicked(shown[i + 1].id);
          }
          if (e.key === "ArrowUp" && i > 0) {
            e.preventDefault();
            setPicked(shown[i - 1].id);
          }
        }}
      />
      <ul class="quick-list" role="listbox" aria-label={t("workspaces")}>
        {shown.slice(0, 8).map((s) => (
          <li
            key={s.id}
            role="option"
            aria-selected={s.id === target?.id}
            onClick={() => setPicked(s.id)}
            onDblClick={save}
          >
            <span class="color-dot" data-color={s.color || ""} aria-hidden="true" />
            <span>{s.name}</span>
            {s === state.here && <small>{t("quickThisWindow")}</small>}
          </li>
        ))}
        {!shown.length && <li class="muted">{t("noMatches")}</li>}
      </ul>
      {target && (target.resources?.length ?? 0) > 1 && (
        <label class="field">
          <span>{t("resourceSection")}</span>
          <select
            id="quickSection"
            value={section}
            onChange={(e) => setSection((e.target as HTMLSelectElement).value)}
          >
            {target.resources!.map((sec) => (
              <option key={sec.id} value={sec.id}>
                {sec.title}
              </option>
            ))}
          </select>
        </label>
      )}
      <div class="quick-actions">
        <button class="btn btn-primary" type="submit" disabled={!target}>
          {t("quickSave")}
        </button>
        <button
          class="btn"
          type="button"
          disabled={!target || target === state.here}
          onClick={move}
        >
          {t("quickMove")}
        </button>
      </div>
    </form>
  );
}

// A task with the page attached, in My Tasks or a workspace; the page's open tasks below.
function AddTask({ state, act }: { state: State; act: Act }) {
  const [title, setTitle] = useState("");
  const [attach, setAttach] = useState(true);
  const [due, setDue] = useState("");
  const [where, setWhere] = useState(state.here?.id ?? "");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const forPage = [
    ...state.tasks.map((task) => ({ task, space: undefined as Space | undefined })),
    ...state.spaces.flatMap((s) => (s.tasks ?? []).map((task) => ({ task, space: s }))),
  ].filter((x) => !x.task.done && x.task.url === state.page.url);
  const add = () =>
    act(async () => {
      const name = title.trim() || state.page.title;
      await request({
        op: "addTask",
        id: where || undefined,
        title: name,
        url: attach ? state.page.url : undefined,
        linkTitle: attach ? state.page.title : undefined,
        due: due || undefined,
      });
      return t("quickTaskAdded", [name]);
    });
  return (
    <form
      class="quick-form"
      onSubmit={(e) => {
        e.preventDefault();
        add();
      }}
    >
      <input
        ref={input}
        id="quickTask"
        placeholder={state.page.title}
        aria-label={t("taskTitle")}
        value={title}
        onInput={(e) => setTitle((e.target as HTMLInputElement).value)}
      />
      <label class="toggle">
        <input
          id="quickAttach"
          type="checkbox"
          checked={attach}
          onChange={(e) => setAttach((e.target as HTMLInputElement).checked)}
        />
        <span>{t("quickAttach")}</span>
      </label>
      <div class="quick-row">
        <label class="field">
          <span>{t("taskDue")}</span>
          <input
            id="quickDue"
            type="date"
            min={isoDay(new Date())}
            value={due}
            onInput={(e) => setDue((e.target as HTMLInputElement).value)}
          />
        </label>
        <label class="field">
          <span>{t("quickTaskWhere")}</span>
          <select
            id="quickWhere"
            value={where}
            onChange={(e) => setWhere((e.target as HTMLSelectElement).value)}
          >
            <option value="">{t("myTasks")}</option>
            {state.spaces.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div class="quick-actions">
        <button class="btn btn-primary" type="submit">
          {t("addTask")}
        </button>
      </div>
      {forPage.length > 0 && (
        <section class="quick-tasks" aria-label={t("quickPageTasks")}>
          <h2>{t("quickPageTasks")}</h2>
          <ul>
            {forPage.map(({ task, space }) => (
              <li key={task.id}>
                <span>{task.title}</span>
                <small>{space ? space.name : t("myTasks")}</small>
              </li>
            ))}
          </ul>
        </section>
      )}
    </form>
  );
}

// Suspend the other tabs of this window now, or keep this site awake for good.
function Sleep({ state, act }: { state: State; act: Act }) {
  const site = siteOf(state.page.url);
  const never = state.settings.neverSuspend ?? [];
  const kept = onSites(state.page.url, never);
  const others = () =>
    act(async () => {
      const tabs = await api.tabs.query({ windowId: state.tab.windowId, discarded: false });
      let n = 0;
      for (const x of tabs) {
        const url = x.pendingUrl || x.url || "";
        if (x.active || x.id === undefined || !entry(x, lazyBase) || url.startsWith(lazyBase))
          continue;
        if (onSites(url, never)) continue;
        if (await api.tabs.discard(x.id).catch(() => undefined)) n++;
      }
      return t("suspendedCount", [String(n)]);
    });
  const toggle = () =>
    act(async () => {
      const next = kept ? never.filter((d) => !onSites(state.page.url, [d])) : [...never, site];
      await request({ op: "settings", settings: { neverSuspend: readSites(next) } });
      return t(kept ? "quickSleepAllowed" : "quickNeverSleeps", [site]);
    });
  return (
    <div class="quick-form">
      <button id="quickSleepOthers" class="btn" onClick={others}>
        {t("quickSleepOthers")}
      </button>
      <button id="quickNever" class="btn" onClick={toggle} disabled={!site}>
        {t(kept ? "quickAllowSleep" : "quickNeverSleep", [site])}
      </button>
      <p class="hint">{t("quickSleepHint")}</p>
    </div>
  );
}

async function main() {
  localize(document);
  document.documentElement.lang = api.i18n?.getUILanguage?.() || "en";
  const root = document.getElementById("quick")!;
  const state = await loadState();
  if (!state) {
    render(<p class="quick hint">{t("quickNoPage")}</p>, root);
    return;
  }
  const start = (params.get("mode") as Mode | null) ?? "save";
  render(<Quick state={state} start={start} />, root);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") window.close();
  });
}
void main();
