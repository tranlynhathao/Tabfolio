import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { t, type Space } from "../../model.ts";
import {
  choose,
  chooseAll,
  chooseTasks,
  chooseWindow,
  personalTasks,
  sections,
  special,
  closeWindow,
  focusWindow,
  home,
  isOpen,
  liveTabs,
  openInNewWindow,
  ownWindow,
  placeBefore,
  query,
  selectedId,
  selectedWindow,
  spaces,
  suggestions,
  windows,
  recentOpen,
  draggedTabs,
} from "../store.ts";
import { windowLabel, windowOf, type OpenWindow } from "../live.ts";
import { closeNow, openNow, scheduleClose, scheduleOpen } from "../hover.ts";
import {
  CloseIcon,
  DownloadIcon,
  FolderIcon,
  OpenWindowIcon,
  PlusIcon,
  SaveIcon,
  SearchIcon,
  SettingsIcon,
  UploadIcon,
  WindowIcon,
  ArchiveIcon,
  ChevronIcon,
  EditIcon,
  TasksIcon,
  LayersIcon,
  TrashIcon,
  SectionIcon,
  MergeIcon,
} from "./Icons.tsx";
import { Menu, MenuSep } from "./Menu.tsx";
import {
  deleteSection,
  moveSection,
  moveMany,
  moveToSection,
  newBrowsingSession,
  newSection,
  newSpace,
  renameSection,
  setArchived,
  toggleSection,
  mergeHere,
} from "../content.ts";
import { SpaceMenuItems, clickHint } from "./SpaceMenu.tsx";
import type { DetailHandles } from "./Detail.tsx";
import type { TabRef } from "../../messages.ts";

interface Props {
  handles: () => DetailHandles | null;
  onCreate: () => void;
  onImport: () => void;
  onExport: () => void;
  onSettings: () => void;
}
/** Tabs dragged from another workspace can be dropped on this one. */
const tabDrop = (s: Space) => {
  const d = draggedTabs.value;
  return d && d.from !== s.id ? d : null;
};
// A place dragged tabs can be dropped on: highlighted while they are over it.
function useTabTarget(accept: () => boolean, onDrop: (refs: TabRef[]) => void) {
  const [over, setOver] = useState(false);
  const handlers = {
    onDragOver: (e: DragEvent) => {
      if (!draggedTabs.value || !accept()) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      if (!over) setOver(true);
    },
    onDragLeave: (e: DragEvent) => {
      if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null))
        setOver(false);
    },
    onDrop: (e: DragEvent) => {
      setOver(false);
      const d = draggedTabs.value;
      if (!d || !accept()) return;
      e.preventDefault();
      draggedTabs.value = null;
      onDrop(d.refs);
    },
  };
  return [over, handlers] as const;
}
// Shown while tabs are dragged: drop them here to put them in a new window.
function NewWindowDrop() {
  const [over, handlers] = useTabTarget(
    () => true,
    (refs) => moveMany(refs, { newWindow: true }, t("moveToNew")),
  );
  if (!draggedTabs.value) return null;
  return (
    <div id="dropNewWindow" class={"drop-new" + (over ? " is-over" : "")} {...handlers}>
      <OpenWindowIcon />
      <span>{t("dropNewWindow")}</span>
    </div>
  );
}
// Brand, search, the Open and Saved lists and the backup commands.
export function Sidebar({ handles, onCreate, onImport, onExport, onSettings }: Props) {
  const ws = windows.value;
  const all = spaces.value;
  const unsaved = ws.filter((w) => !w.space);
  const closed = all.filter((s) => !isOpen(s) && !s.archived);
  const archived = all.filter((s) => s.archived && !isOpen(s));
  const secs = sections.value;
  const known = new Set(secs.map((x) => x.id));
  const loose = closed.filter((s) => !s.section || !known.has(s.section));
  const searching = !!query.value;
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [showArchive, setShowArchive] = useState(false);
  const today = [...personalTasks.value, ...all.flatMap((x) => x.tasks ?? [])].filter(
    (x) => x.list === "today" && !x.done,
  ).length;
  const dragFor = (s: Space): Drag => ({
    dragging: dragging === s.id,
    over: over === s.id && dragging !== s.id,
    start: () => setDragging(s.id),
    enter: () => setOver(s.id),
    end: () => {
      setDragging(null);
      setOver(null);
    },
    drop: () => {
      const moved = dragging && all.find((x) => x.id === dragging);
      // Dropped on a workspace of another section: it joins that section there.
      if (moved && (moved.section || "") !== (s.section || ""))
        void moveToSection(moved, s.section || null);
      if (dragging) placeBefore(dragging, s.id);
      setDragging(null);
      setOver(null);
    },
  });
  const item = (s: Space) => (
    <SpaceItem
      key={s.id}
      s={s}
      handles={handles}
      selected={!searching && selectedId.value === s.id}
      drag={dragFor(s)}
    />
  );
  return (
    <aside class="sidebar" onMouseLeave={scheduleClose}>
      <div class="brand">
        <img src="icons/32.png" width="24" height="24" alt="" />
        <span>Tabfolio</span>
      </div>
      <label class="search" for="search">
        <span class="visually-hidden">{t("searchLabel")}</span>
        <SearchIcon />
        <input
          id="search"
          type="search"
          placeholder={t("searchPlaceholder")}
          autocomplete="off"
          spellcheck={false}
          aria-keyshortcuts="/"
          value={query.value}
          onInput={(e) => {
            query.value = (e.target as HTMLInputElement).value;
            recentOpen.value = !query.value;
          }}
          onFocus={() => {
            if (!query.value) recentOpen.value = true;
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              query.value = "";
              recentOpen.value = false;
            } else if (e.key === "Enter") {
              e.preventDefault();
              document.querySelector<HTMLElement>("#content .row")?.click();
            }
          }}
        />
      </label>
      <div class="create-row">
        <button id="create" class="btn btn-primary btn-block" onClick={onCreate}>
          <PlusIcon />
          <span>{t("saveWindow")}</span>
        </button>
        <Menu label={t("newMenu")} icon={<PlusIcon />} buttonClass="btn btn-primary btn-square">
          <button role="menuitem" onClick={() => void newSpace()}>
            <FolderIcon />
            <span>{t("newSpace")}</span>
          </button>
          <button role="menuitem" onClick={() => void newSection()}>
            <SectionIcon />
            <span>{t("newSection")}</span>
          </button>
          <button role="menuitem" onClick={newBrowsingSession}>
            <WindowIcon />
            <span>{t("newSession")}</span>
          </button>
        </Menu>
      </div>
      <button
        id="myTasks"
        class="item item-tasks"
        aria-current={!searching && special.value === "tasks"}
        onClick={chooseTasks}
      >
        <span class="item-icon">
          <TasksIcon />
        </span>
        <span class="item-name">{t("myTasks")}</span>
        {today > 0 && <span class="count live">{today}</span>}
      </button>
      <button
        id="allWindows"
        class="item item-tasks"
        aria-current={!searching && special.value === "all"}
        onClick={chooseAll}
        title={t("allWindowsHint")}
      >
        <span class="item-icon">
          <LayersIcon />
        </span>
        <span class="item-name">{t("allWindows")}</span>
        <span class="count">{ws.reduce((n, w) => n + w.items.length, 0)}</span>
      </button>
      <div class="lists">
        <NewWindowDrop />
        {(ws.some((w) => w.space) || unsaved.length > 0) && (
          <section>
            <h2 class="section-title">{t("sectionOpen")}</h2>
            <div class="list">
              {ws.map((w) =>
                w.space ? (
                  <SpaceItem
                    key={w.space.id}
                    s={w.space}
                    open
                    handles={handles}
                    selected={!searching && selectedId.value === w.space.id}
                  />
                ) : (
                  <WindowItem
                    key={w.windowId}
                    w={w}
                    handles={handles}
                    selected={!searching && selectedWindow.value === w.windowId}
                  />
                ),
              )}
            </div>
          </section>
        )}
        <section>
          <h2 class="section-title">{t("sectionSaved")}</h2>
          <nav id="spaces" class="list" aria-label={t("savedWorkspaces")}>
            {loose.map(item)}
            {secs.map((sec, i) => {
              const members = closed.filter((x) => x.section === sec.id);
              return (
                <div
                  key={sec.id}
                  class={"group" + (over === "sec:" + sec.id ? " is-over" : "")}
                  onDragOver={(e) => {
                    // Over a workspace inside the section, that workspace is the target.
                    if (!dragging || (e.target as HTMLElement).closest(".group-items .item-row"))
                      return;
                    e.preventDefault();
                    setOver("sec:" + sec.id);
                  }}
                  onDrop={(e) => {
                    if (!dragging || over !== "sec:" + sec.id) return;
                    e.preventDefault();
                    const moved = all.find((x) => x.id === dragging);
                    if (moved) void moveToSection(moved, sec.id);
                    setDragging(null);
                    setOver(null);
                  }}
                >
                  <div class="group-head item-row">
                    <button
                      class="item group-name"
                      aria-expanded={!sec.collapsed}
                      onClick={() => void toggleSection(sec.id)}
                    >
                      <span class={"item-icon chevron" + (sec.collapsed ? "" : " is-open")}>
                        <ChevronIcon size={14} />
                      </span>
                      <span class="item-name">{sec.name}</span>
                      <span class="count">{members.length}</span>
                    </button>
                    <div class="item-actions">
                      <button
                        class="item-action"
                        title={t("newSpaceIn")}
                        aria-label={t("newSpaceIn")}
                        onClick={() => void newSpace(sec.id)}
                      >
                        <PlusIcon />
                      </button>
                      <Menu label={t("sectionActions")} buttonClass="item-action">
                        <button role="menuitem" onClick={() => void renameSection(sec.id)}>
                          <EditIcon />
                          <span>{t("renameSection")}</span>
                        </button>
                        <button
                          role="menuitem"
                          disabled={i === 0}
                          onClick={() => void moveSection(sec.id, -1)}
                        >
                          <span class="menu-spacer" />
                          <span>{t("moveUp")}</span>
                        </button>
                        <button
                          role="menuitem"
                          disabled={i === secs.length - 1}
                          onClick={() => void moveSection(sec.id, 1)}
                        >
                          <span class="menu-spacer" />
                          <span>{t("moveDown")}</span>
                        </button>
                        <MenuSep />
                        <button
                          role="menuitem"
                          class="danger"
                          onClick={() => void deleteSection(sec.id)}
                        >
                          <TrashIcon />
                          <span>{t("deleteSection")}</span>
                        </button>
                      </Menu>
                    </div>
                  </div>
                  {!sec.collapsed && (
                    <div class="group-items">
                      {members.map(item)}
                      {!members.length && <p class="list-empty">{t("dropHere")}</p>}
                    </div>
                  )}
                </div>
              );
            })}
            {!closed.length && (
              <p class="list-empty">{all.length ? t("allOpen") : t("noWorkspaces")}</p>
            )}
          </nav>
        </section>
        {archived.length > 0 && (
          <section class="archive">
            <button
              class="item archive-toggle"
              aria-expanded={showArchive}
              onClick={() => setShowArchive(!showArchive)}
            >
              <span class="item-icon">
                <ArchiveIcon />
              </span>
              <span class="item-name">{t("archive")}</span>
              <span class="count">{archived.length}</span>
            </button>
            {showArchive && (
              <div class="list">
                {archived.map((s) => (
                  <ItemRow
                    key={s.id}
                    item={
                      <button
                        class="item is-archived"
                        aria-current={!searching && selectedId.value === s.id}
                        onClick={() => choose(s.id)}
                      >
                        <span class="item-icon" data-color={s.color || ""}>
                          {s.color ? <span class="color-dot" /> : <FolderIcon />}
                        </span>
                        <span class="item-name">{s.name}</span>
                      </button>
                    }
                    actions={() => (
                      <button
                        class="item-action"
                        title={t("unarchive")}
                        aria-label={t("unarchive")}
                        onClick={() => void setArchived(s, false)}
                      >
                        <ArchiveIcon />
                      </button>
                    )}
                  />
                ))}
              </div>
            )}
          </section>
        )}
      </div>
      <footer class="sidebar-footer">
        <button
          id="import"
          class="btn btn-ghost"
          aria-label={t("importBackup")}
          title={t("importBackup")}
          onClick={onImport}
        >
          <UploadIcon />
          <span>{t("importShort")}</span>
        </button>
        <button
          id="export"
          class="btn btn-ghost"
          aria-label={t("exportBackup")}
          title={t("exportBackup")}
          disabled={!all.length}
          onClick={onExport}
        >
          <DownloadIcon />
          <span>{t("exportShort")}</span>
        </button>
        <button
          id="settings"
          class="btn btn-ghost btn-icon-only"
          title={t("settings")}
          aria-label={t("settings")}
          onClick={onSettings}
        >
          <SettingsIcon />
        </button>
      </footer>
    </aside>
  );
}
interface Drag {
  dragging: boolean;
  over: boolean;
  start: () => void;
  enter: () => void;
  end: () => void;
  drop: () => void;
}
const previewFor = (el: HTMLElement, make: (rect: DOMRect) => Parameters<typeof openNow>[0]) =>
  make(el.getBoundingClientRect());
// A sidebar row: the item button, and on hover or focus its window actions. The actions stay
// shown while their menu is open. Their names never repeat the item's name.
function ItemRow({
  item,
  actions,
}: {
  item: ComponentChildren;
  actions: (onMenu: (open: boolean) => void) => ComponentChildren;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div class={"item-row" + (menuOpen ? " is-menu-open" : "")}>
      {item}
      <div class="item-actions">{actions(setMenuOpen)}</div>
    </div>
  );
}
const ActionButton = ({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ComponentChildren;
}) => (
  <button class="item-action" title={label} aria-label={label} onClick={onClick}>
    {children}
  </button>
);
function SpaceItem({
  s,
  open = false,
  selected,
  drag,
  handles,
}: {
  s: Space;
  open?: boolean;
  selected: boolean;
  drag?: Drag;
  handles: () => DetailHandles | null;
}) {
  const n = s.current.tabs.length;
  const [tabOver, setTabOver] = useState(false);
  const windowId = open ? windowOf(liveTabs.value, home, s.id) : null;
  const here = windowId !== null && windowId === ownWindow.value;
  const matched = !open && suggestions.value.some((x) => x.spaceId === s.id);
  const target = (el: HTMLElement) =>
    previewFor(el, (rect) => ({ kind: "space", id: s.id, rect, anchor: el }));
  const item = (
    <button
      class={
        "item" + (drag?.dragging ? " is-dragging" : "") + (drag?.over || tabOver ? " is-over" : "")
      }
      aria-current={selected}
      title={
        s.name +
        (open ? " · " + t("stateOpen") : matched ? " · " + t("windowOpenUnlinked") : "") +
        " — " +
        t("previewHint") +
        " " +
        t("newWindowHint", [clickHint()])
      }
      draggable={!!drag}
      onClick={(e) => {
        closeNow();
        // ⌘/Ctrl-click opens the workspace in a new window, as in Workona.
        if (e.metaKey || e.ctrlKey) openInNewWindow(s);
        else choose(s.id);
      }}
      onAuxClick={(e) => {
        if (e.button !== 1) return;
        e.preventDefault();
        closeNow();
        openInNewWindow(s);
      }}
      onMouseEnter={(e) => {
        // currentTarget is cleared after dispatch; capture it before the hover delay.
        const el = e.currentTarget as HTMLElement;
        scheduleOpen(() => target(el));
      }}
      onMouseLeave={scheduleClose}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") {
          e.preventDefault();
          openNow(target(e.currentTarget as HTMLElement), true);
        }
      }}
      onDragStart={(e) => {
        if (!drag) return;
        e.dataTransfer?.setData("text/plain", s.id);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
        closeNow();
        drag.start();
      }}
      onDragEnter={(e) => {
        if (tabDrop(s)) {
          e.preventDefault();
          setTabOver(true);
          return;
        }
        if (!drag) return;
        e.preventDefault();
        drag.enter();
      }}
      onDragLeave={() => setTabOver(false)}
      onDragOver={(e) => {
        if (!drag && !tabDrop(s)) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      }}
      onDrop={(e) => {
        const tabs = tabDrop(s);
        if (tabs) {
          e.preventDefault();
          setTabOver(false);
          draggedTabs.value = null;
          moveMany(tabs.refs, { id: s.id }, s.name);
          return;
        }
        if (!drag) return;
        e.preventDefault();
        drag.drop();
      }}
      onDragEnd={() => drag?.end()}
    >
      <span
        class={"item-icon" + (open ? " is-live" : matched ? " is-match" : "")}
        data-color={s.color || ""}
      >
        {s.color ? <span class="color-dot" /> : <FolderIcon />}
      </span>
      <span class="item-name">{s.name}</span>
      <span class={"count" + (open ? " live" : "")}>{n}</span>
    </button>
  );
  return (
    <ItemRow
      item={item}
      actions={(onMenu) => (
        <>
          {windowId === null ? (
            <ActionButton label={t("openNewWindow")} onClick={() => openInNewWindow(s)}>
              <OpenWindowIcon />
            </ActionButton>
          ) : (
            !here && (
              <>
                <ActionButton label={t("goToWindow")} onClick={() => focusWindow(windowId)}>
                  <OpenWindowIcon />
                </ActionButton>
                <ActionButton label={t("closeWindow")} onClick={() => closeWindow(s)}>
                  <CloseIcon />
                </ActionButton>
              </>
            )
          )}
          <Menu label={t("workspaceActions")} buttonClass="item-action" onToggle={onMenu}>
            <SpaceMenuItems s={s} handles={handles()} />
          </Menu>
        </>
      )}
    />
  );
}
function WindowItem({
  w,
  selected,
  handles,
}: {
  w: OpenWindow;
  selected: boolean;
  handles: () => DetailHandles | null;
}) {
  const label = windowLabel(w, (n) => t("plusMore", [n]), t("emptyWindow"));
  const match = suggestions.value.find((x) => x.windowId === w.windowId);
  const matchName = match ? spaces.value.find((s) => s.id === match.spaceId)?.name : undefined;
  const here = w.windowId === ownWindow.value;
  const [tabOver, tabHandlers] = useTabTarget(
    () => draggedTabs.value?.window !== w.windowId,
    (refs) => moveMany(refs, { windowId: w.windowId }, label),
  );
  const target = (el: HTMLElement) =>
    previewFor(el, (rect) => ({ kind: "window", windowId: w.windowId, rect, anchor: el }));
  const item = (
    <button
      class={"item item-window" + (tabOver ? " is-over" : "")}
      {...tabHandlers}
      aria-current={selected}
      title={label + " · " + t("unsavedWindow")}
      onClick={() => {
        closeNow();
        chooseWindow(w.windowId);
      }}
      onMouseEnter={(e) => {
        // currentTarget is cleared after dispatch; capture it before the hover delay.
        const el = e.currentTarget as HTMLElement;
        scheduleOpen(() => target(el));
      }}
      onMouseLeave={scheduleClose}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") {
          e.preventDefault();
          openNow(target(e.currentTarget as HTMLElement), true);
        }
      }}
    >
      <span class="item-icon">
        <WindowIcon />
      </span>
      <span class="item-name">
        {label}
        {matchName && <span class="item-match">{t("matchesShort", [matchName])}</span>}
      </span>
      <span class="count">{w.entries.length}</span>
    </button>
  );
  return (
    <ItemRow
      item={item}
      actions={() => (
        <>
          <ActionButton
            label={t("saveAsWorkspace")}
            onClick={() => handles()?.saveWindow(w.windowId)}
          >
            <SaveIcon />
          </ActionButton>
          {!here && (
            <>
              <ActionButton label={t("mergeIntoThis")} onClick={() => void mergeHere(w.windowId)}>
                <MergeIcon />
              </ActionButton>
              <ActionButton label={t("goToWindow")} onClick={() => focusWindow(w.windowId)}>
                <OpenWindowIcon />
              </ActionButton>
              <ActionButton
                label={t("closeWindow")}
                onClick={() => handles()?.closeUnsaved(w.windowId, w.entries.length)}
              >
                <CloseIcon />
              </ActionButton>
            </>
          )}
        </>
      )}
    />
  );
}
