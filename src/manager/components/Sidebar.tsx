import { useState } from "preact/hooks";
import { t, type Space } from "../../model.ts";
import {
  choose,
  chooseWindow,
  isOpen,
  placeBefore,
  query,
  selectedId,
  selectedWindow,
  spaces,
  suggestions,
  windows,
} from "../store.ts";
import { windowLabel, type OpenWindow } from "../live.ts";
import { closeNow, openNow, scheduleClose, scheduleOpen } from "../hover.ts";
import {
  DownloadIcon,
  FolderIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  UploadIcon,
  WindowIcon,
} from "./Icons.tsx";

interface Props {
  onCreate: () => void;
  onImport: () => void;
  onExport: () => void;
  onSettings: () => void;
}
// Brand, search, the Open and Saved lists and the backup commands.
export function Sidebar({ onCreate, onImport, onExport, onSettings }: Props) {
  const ws = windows.value;
  const all = spaces.value;
  const unsaved = ws.filter((w) => !w.space);
  const closed = all.filter((s) => !isOpen(s));
  const searching = !!query.value;
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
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
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") query.value = "";
            else if (e.key === "Enter") {
              e.preventDefault();
              document.querySelector<HTMLElement>("#content .row")?.click();
            }
          }}
        />
      </label>
      <button id="create" class="btn btn-primary btn-block" onClick={onCreate}>
        <PlusIcon />
        <span>{t("saveWindow")}</span>
      </button>
      <div class="lists">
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
                    selected={!searching && selectedId.value === w.space.id}
                  />
                ) : (
                  <WindowItem
                    key={w.windowId}
                    w={w}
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
            {closed.map((s) => (
              <SpaceItem
                key={s.id}
                s={s}
                selected={!searching && selectedId.value === s.id}
                drag={{
                  dragging: dragging === s.id,
                  over: over === s.id && dragging !== s.id,
                  start: () => setDragging(s.id),
                  enter: () => setOver(s.id),
                  end: () => {
                    setDragging(null);
                    setOver(null);
                  },
                  drop: () => {
                    if (dragging) placeBefore(dragging, s.id);
                    setDragging(null);
                    setOver(null);
                  },
                }}
              />
            ))}
            {!closed.length && (
              <p class="list-empty">{all.length ? t("allOpen") : t("noWorkspaces")}</p>
            )}
          </nav>
        </section>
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
function SpaceItem({
  s,
  open = false,
  selected,
  drag,
}: {
  s: Space;
  open?: boolean;
  selected: boolean;
  drag?: Drag;
}) {
  const n = s.current.tabs.length;
  const matched = !open && suggestions.value.some((x) => x.spaceId === s.id);
  const target = (el: HTMLElement) =>
    previewFor(el, (rect) => ({ kind: "space", id: s.id, rect, anchor: el }));
  return (
    <button
      class={"item" + (drag?.dragging ? " is-dragging" : "") + (drag?.over ? " is-over" : "")}
      aria-current={selected}
      title={
        s.name +
        (open ? " · " + t("stateOpen") : matched ? " · " + t("windowOpenUnlinked") : "") +
        " — " +
        t("previewHint")
      }
      draggable={!!drag}
      onClick={() => {
        closeNow();
        choose(s.id);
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
        if (!drag) return;
        e.preventDefault();
        drag.enter();
      }}
      onDragOver={(e) => {
        if (!drag) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      }}
      onDrop={(e) => {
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
}
function WindowItem({ w, selected }: { w: OpenWindow; selected: boolean }) {
  const label = windowLabel(w, (n) => t("plusMore", [n]), t("emptyWindow"));
  const match = suggestions.value.find((x) => x.windowId === w.windowId);
  const matchName = match ? spaces.value.find((s) => s.id === match.spaceId)?.name : undefined;
  const target = (el: HTMLElement) =>
    previewFor(el, (rect) => ({ kind: "window", windowId: w.windowId, rect, anchor: el }));
  return (
    <button
      class="item item-window"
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
}
