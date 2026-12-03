import { useState } from "preact/hooks";
import { dueState, isoDay, t, type Space, type Task, type TaskList } from "../../model.ts";
import { choose, focusItem, openUrls, personalTasks, spaces, api } from "../store.ts";
import {
  addTask,
  attachTab,
  clearDone,
  deleteTask,
  editTaskNote,
  resetTasks,
  setDue,
  updateTask,
} from "../content.ts";
import { Favicon } from "./Favicon.tsx";
import { Menu } from "./Menu.tsx";
import { CheckIcon, ChevronIcon, PlusIcon, StarIcon, TrashIcon, LinkIcon } from "./Icons.tsx";

function AddTask({ s, list }: { s: Space | null; list?: TaskList }) {
  const [text, setText] = useState("");
  return (
    <form
      class="task-add"
      onSubmit={(e) => {
        e.preventDefault();
        void addTask(s, text, list);
        setText("");
      }}
    >
      <PlusIcon />
      <input
        value={text}
        placeholder={t("addTask")}
        aria-label={t("addTask")}
        onInput={(e) => setText((e.target as HTMLInputElement).value)}
      />
    </form>
  );
}
function openLink(url: string) {
  const tab = openUrls.value.get(url);
  if (tab?.id !== undefined) {
    void api.tabs.update(tab.id, { active: true });
    if (tab.windowId !== undefined) void api.windows.update(tab.windowId, { focused: true });
  } else void api.tabs.create({ url });
}
export function TaskRow({
  s,
  task,
  showSpace = false,
}: {
  s: Space | null;
  task: Task;
  showSpace?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const highlighted = focusItem.value === task.id;
  return (
    <div class={"task" + (task.done ? " is-done" : "") + (highlighted ? " is-focus" : "")}>
      <button
        class="task-check"
        role="checkbox"
        aria-checked={task.done}
        aria-label={t(task.done ? "markUndone" : "markDone", [task.title])}
        onClick={() => void updateTask(s, task.id, { done: !task.done })}
      >
        {task.done && <CheckIcon size={13} />}
      </button>
      <div class="task-main">
        {editing ? (
          <input
            class="task-edit"
            value={task.title}
            aria-label={t("taskTitle")}
            ref={(el) => el?.focus()}
            onBlur={(e) => {
              setEditing(false);
              const v = (e.target as HTMLInputElement).value.trim();
              if (v && v !== task.title) void updateTask(s, task.id, { title: v });
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              if (e.key === "Escape") setEditing(false);
            }}
          />
        ) : (
          <span class="task-title" onDblClick={() => setEditing(true)}>
            {task.title}
          </span>
        )}
        {task.note && <span class="task-note">{task.note}</span>}
        <span class="task-meta">
          {task.due && <DueChip due={task.due} done={task.done} />}
          {showSpace && s && (
            <button class="chip" onClick={() => choose(s.id, "tasks")}>
              <span class="color-dot" data-color={s.color || ""} aria-hidden="true" />
              {s.name}
            </button>
          )}
          {task.url && (
            <button class="chip link" onClick={() => openLink(task.url!)} title={task.url}>
              <Favicon url={task.url} />
              <span>{task.linkTitle || new URL(task.url).hostname}</span>
            </button>
          )}
        </span>
      </div>
      <div class="task-actions">
        <button
          class={"btn-icon" + (task.list ? " is-on" : "")}
          title={t(task.list ? "removeFromMyTasks" : "addToToday")}
          aria-label={t(task.list ? "removeFromMyTasks" : "addToToday")}
          aria-pressed={!!task.list}
          onClick={() => void updateTask(s, task.id, { list: task.list ? undefined : "today" })}
        >
          <StarIcon />
        </button>
        <Menu label={t("taskActions")} buttonClass="btn-icon">
          <button role="menuitem" onClick={() => void updateTask(s, task.id, { list: "today" })}>
            <span class="menu-spacer" />
            <span>{t("listToday")}</span>
          </button>
          <button role="menuitem" onClick={() => void updateTask(s, task.id, { list: "soon" })}>
            <span class="menu-spacer" />
            <span>{t("listSoon")}</span>
          </button>
          {task.list && (
            <button
              role="menuitem"
              onClick={() => void updateTask(s, task.id, { list: undefined })}
            >
              <span class="menu-spacer" />
              <span>{t("removeFromMyTasks")}</span>
            </button>
          )}
          <button role="menuitem" onClick={() => void setDue(s, task.id)}>
            <span class="menu-spacer" />
            <span>{t(task.due ? "changeDue" : "setDue")}</span>
          </button>
          <button role="menuitem" onClick={() => void editTaskNote(s, task.id)}>
            <span class="menu-spacer" />
            <span>{t("taskNote")}</span>
          </button>
          <button role="menuitem" onClick={() => void attachTab(s, task.id)}>
            <LinkIcon />
            <span>{t("attachPage")}</span>
          </button>
          <button role="menuitem" onClick={() => setEditing(true)}>
            <span class="menu-spacer" />
            <span>{t("renameTask")}</span>
          </button>
          <button role="menuitem" class="danger" onClick={() => void deleteTask(s, task.id)}>
            <TrashIcon />
            <span>{t("deleteTask")}</span>
          </button>
        </Menu>
      </div>
    </div>
  );
}
// Due date: red when overdue or due today, as in Workona.
function DueChip({ due, done }: { due: string; done: boolean }) {
  const state = done ? null : dueState(due, isoDay(new Date()));
  const [y, m, d] = due.split("-").map(Number);
  const label = new Date(y, m - 1, d).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  });
  return (
    <span class={"chip due" + (state ? " is-" + state : "")} title={t("taskDue")}>
      {state === "today" ? t("dueToday") : state === "overdue" ? t("overdue", [label]) : label}
    </span>
  );
}
function DoneList({ s, done }: { s: Space | null; done: Task[] }) {
  const [shown, setShown] = useState(false);
  if (!done.length) return null;
  return (
    <div class="done-list">
      <div class="done-head">
        <button class="collapse" aria-expanded={shown} onClick={() => setShown(!shown)}>
          <ChevronIcon />
          <span>{t("completedCount", [String(done.length)])}</span>
        </button>
        <button class="btn btn-ghost btn-small" onClick={() => void resetTasks(s)}>
          {t("resetTasks")}
        </button>
        <button class="btn btn-ghost btn-small" onClick={() => void clearDone(s)}>
          {t("clearCompleted")}
        </button>
      </div>
      {shown && done.map((x) => <TaskRow key={x.id} s={s} task={x} />)}
    </div>
  );
}
// The tasks of one workspace.
export function TasksView({ s }: { s: Space }) {
  const tasks = s.tasks ?? [];
  const open = tasks.filter((x) => !x.done);
  return (
    <div class="tasks">
      <section class="card">
        <div class="card-body">
          <AddTask s={s} />
          {!open.length && <p class="hint">{t("noTasks")}</p>}
          {open.map((x) => (
            <TaskRow key={x.id} s={s} task={x} />
          ))}
          <DoneList s={s} done={tasks.filter((x) => x.done)} />
        </div>
      </section>
    </div>
  );
}
// My Tasks: Today and Soon across every workspace, own tasks, then each workspace's list.
export function MyTasksView() {
  const own = personalTasks.value;
  const withSpace = spaces.value.flatMap((s) => (s.tasks ?? []).map((task) => ({ s, task })));
  const listed = (list: TaskList) => [
    ...own.filter((x) => x.list === list && !x.done).map((task) => ({ s: null, task })),
    ...withSpace.filter((x) => x.task.list === list && !x.task.done),
  ];
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const groups = spaces.value.filter(
    (s) => !s.archived && (s.tasks ?? []).some((x) => !x.done && !x.list),
  );
  return (
    <div class="tasks my-tasks">
      {(["today", "soon"] as const).map((list) => (
        <section
          class="card"
          key={list}
          aria-label={t(list === "today" ? "listToday" : "listSoon")}
        >
          <header class="card-head">
            <h3>{t(list === "today" ? "listToday" : "listSoon")}</h3>
            <span class="muted">{listed(list).length}</span>
          </header>
          <div class="card-body">
            <AddTask s={null} list={list} />
            {listed(list).map(({ s, task }) => (
              <TaskRow key={task.id} s={s} task={task} showSpace />
            ))}
          </div>
        </section>
      ))}
      <section class="card" aria-label={t("otherTasks")}>
        <header class="card-head">
          <h3>{t("otherTasks")}</h3>
        </header>
        <div class="card-body">
          <AddTask s={null} />
          {own
            .filter((x) => !x.done && !x.list)
            .map((x) => (
              <TaskRow key={x.id} s={null} task={x} />
            ))}
          <DoneList s={null} done={own.filter((x) => x.done)} />
        </div>
      </section>
      {groups.map((s) => {
        const open = expanded.has(s.id);
        const tasks = (s.tasks ?? []).filter((x) => !x.done && !x.list);
        return (
          <section class="card" key={s.id} aria-label={s.name}>
            <header class="card-head">
              <button
                class="collapse"
                aria-expanded={open}
                onClick={() => {
                  const next = new Set(expanded);
                  if (open) next.delete(s.id);
                  else next.add(s.id);
                  setExpanded(next);
                }}
              >
                <ChevronIcon />
              </button>
              <span class="color-dot" data-color={s.color || ""} aria-hidden="true" />
              <h3>
                <button class="link-button" onClick={() => choose(s.id, "tasks")}>
                  {s.name}
                </button>
              </h3>
              <span class="muted">{tasks.length}</span>
            </header>
            {open && (
              <div class="card-body">
                {tasks.map((x) => (
                  <TaskRow key={x.id} s={s} task={x} />
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
