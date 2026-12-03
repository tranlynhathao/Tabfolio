import { useState } from "preact/hooks";
import { t, type Resource, type ResourceSection, type Space } from "../../model.ts";
import { copyLink, isOpen, openUrls, spaces } from "../store.ts";
import {
  addResourceSection,
  addResources,
  closeAll,
  copyLinks,
  deleteResourceSection,
  editResource,
  moveResourcesTo,
  openAll,
  openOnly,
  isOpenSpace,
  mailLinks,
  openResource,
  placeResource,
  removeResources,
  renameResourceSection,
  updateResourceSection,
} from "../content.ts";
import { hostOf } from "../../favicon.ts";
import { Favicon } from "./Favicon.tsx";
import { Menu, MenuLabel, MenuSep } from "./Menu.tsx";
import { ChevronIcon, CopyIcon, EditIcon, MoveIcon, PlusIcon, TrashIcon } from "./Icons.tsx";

// Resources: saved links in sections, apart from the workspace's tabs. A resource that is
// open in any window is marked and clicking it switches there; ⌘/Ctrl-click opens a copy.
export function ResourcesView({ s }: { s: Space }) {
  const all = s.resources ?? [];
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [drag, setDrag] = useState<string | null>(null);
  const [last, setLast] = useState<string | null>(null);
  const ids = all.flatMap((sec) => sec.items.map((r) => r.id));
  const pick = (id: string, e: MouseEvent | KeyboardEvent) => {
    const next = new Set(picked);
    if (e.shiftKey && last) {
      const a = ids.indexOf(last),
        b = ids.indexOf(id);
      for (const x of ids.slice(Math.min(a, b), Math.max(a, b) + 1)) next.add(x);
    } else if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
    setLast(id);
  };
  const chosen = all.flatMap((sec) => sec.items).filter((r) => picked.has(r.id));
  const others = spaces.value.filter((x) => x.id !== s.id && !x.archived);
  return (
    <div class="resources">
      {chosen.length > 0 && (
        <div class="bulk" role="toolbar" aria-label={t("selection")}>
          <strong>{t("selectedCount", [String(chosen.length)])}</strong>
          <button class="btn" onClick={() => chosen.forEach((r) => openResource(s, r, true))}>
            {t("open")}
          </button>
          <button class="btn" onClick={() => void copyLinks(chosen)}>
            <CopyIcon />
            <span>{t("copyLinks")}</span>
          </button>
          <Menu
            label={t("moveToSpace")}
            icon={
              <>
                <MoveIcon />
                <span>{t("moveToSpace")}</span>
              </>
            }
            buttonClass="btn"
          >
            <div class="menu-scroll">
              {others.map((x) => (
                <button
                  key={x.id}
                  role="menuitem"
                  onClick={() => {
                    void moveResourcesTo(
                      s,
                      chosen.map((r) => r.id),
                      x,
                    );
                    setPicked(new Set());
                  }}
                >
                  <span class="color-dot" data-color={x.color || ""} aria-hidden="true" />
                  <span class="menu-text">{x.name}</span>
                </button>
              ))}
            </div>
          </Menu>
          <button
            class="btn btn-danger-soft"
            onClick={() => {
              void removeResources(
                s,
                chosen.map((r) => r.id),
              );
              setPicked(new Set());
            }}
          >
            <TrashIcon />
            <span>{t("delete")}</span>
          </button>
          <button class="btn btn-ghost" onClick={() => setPicked(new Set())}>
            {t("clearSelection")}
          </button>
        </div>
      )}
      {!all.length && (
        <div class="empty">
          <p>{t("noResources")}</p>
        </div>
      )}
      {all.map((sec) => (
        <ResourceSectionView
          key={sec.id}
          s={s}
          sec={sec}
          picked={picked}
          pick={pick}
          drag={drag}
          setDrag={setDrag}
          others={others}
        />
      ))}
      <button class="btn add-section" onClick={() => void addResourceSection(s)}>
        <PlusIcon />
        <span>{t("newResourceSection")}</span>
      </button>
    </div>
  );
}

function ResourceSectionView({
  s,
  sec,
  picked,
  pick,
  drag,
  setDrag,
  others,
}: {
  s: Space;
  sec: ResourceSection;
  picked: Set<string>;
  pick: (id: string, e: MouseEvent | KeyboardEvent) => void;
  drag: string | null;
  setDrag: (id: string | null) => void;
  others: Space[];
}) {
  const open = sec.items.filter((r) => openUrls.value.has(r.url)).length;
  const index = (s.resources ?? []).findIndex((x) => x.id === sec.id);
  const count = (s.resources ?? []).length;
  return (
    <section
      class={"card resource-section" + (sec.collapsed ? " is-collapsed" : "")}
      aria-label={sec.title}
      onDragOver={(e) => {
        if (drag) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!drag) return;
        e.preventDefault();
        void placeResource(s, drag, sec.id);
        setDrag(null);
      }}
    >
      <header class="card-head">
        <button
          class="collapse"
          aria-expanded={!sec.collapsed}
          aria-label={sec.collapsed ? t("expand") : t("collapse")}
          onClick={() =>
            void updateResourceSection(s, sec.id, (x) => {
              if (x.collapsed) delete x.collapsed;
              else x.collapsed = true;
            })
          }
        >
          <ChevronIcon />
        </button>
        <h3>{sec.title}</h3>
        <span class="muted">{sec.items.length}</span>
        <div class="card-actions">
          <button
            class="btn btn-small"
            onClick={() => openAll(s, sec)}
            disabled={!sec.items.length}
          >
            {t("openAll")}
          </button>
          {open > 0 && (
            <button class="btn btn-small" onClick={() => closeAll(s, sec)}>
              {t("closeAll")}
            </button>
          )}
          <button
            class="btn-icon"
            title={t("addResources")}
            aria-label={t("addResources")}
            onClick={() => void addResources(s, sec.id)}
          >
            <PlusIcon />
          </button>
          <Menu label={t("sectionActions")} buttonClass="btn-icon">
            <button role="menuitem" onClick={() => void renameResourceSection(s, sec.id)}>
              <EditIcon />
              <span>{t("renameSection")}</span>
            </button>
            <button role="menuitem" onClick={() => void copyLinks(sec.items)}>
              <CopyIcon />
              <span>{t("copyLinks")}</span>
            </button>
            <button
              role="menuitem"
              disabled={!sec.items.length || !isOpenSpace(s)}
              title={t("openOnlyHint")}
              onClick={() => void openOnly(s, sec)}
            >
              <span class="menu-spacer" />
              <span>{t("openOnly")}</span>
            </button>
            <button role="menuitem" onClick={() => mailLinks(sec.title, sec.items)}>
              <span class="menu-spacer" />
              <span>{t("sendEmail")}</span>
            </button>
            <button
              role="menuitem"
              disabled={index <= 0}
              onClick={() =>
                void updateResourceSection(s, sec.id, (x, list) => {
                  list.splice(index, 1);
                  list.splice(index - 1, 0, x);
                })
              }
            >
              <span class="menu-spacer" />
              <span>{t("moveUp")}</span>
            </button>
            <button
              role="menuitem"
              disabled={index >= count - 1}
              onClick={() =>
                void updateResourceSection(s, sec.id, (x, list) => {
                  list.splice(index, 1);
                  list.splice(index + 1, 0, x);
                })
              }
            >
              <span class="menu-spacer" />
              <span>{t("moveDown")}</span>
            </button>
            <MenuSep />
            <button
              role="menuitem"
              class="danger"
              onClick={() => void deleteResourceSection(s, sec.id)}
            >
              <TrashIcon />
              <span>{t("deleteSection")}</span>
            </button>
          </Menu>
        </div>
      </header>
      {sec.description && !sec.collapsed && <p class="card-desc">{sec.description}</p>}
      {!sec.collapsed && (
        <div class="card-body">
          {!sec.items.length && <p class="hint">{t("emptySection")}</p>}
          {sec.items.map((r) => (
            <ResourceRow
              key={r.id}
              s={s}
              r={r}
              sectionId={sec.id}
              checked={picked.has(r.id)}
              pick={pick}
              drag={drag}
              setDrag={setDrag}
              others={others}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function ResourceRow({
  s,
  r,
  sectionId,
  checked,
  pick,
  drag,
  setDrag,
  others,
}: {
  s: Space;
  r: Resource;
  sectionId: string;
  checked: boolean;
  pick: (id: string, e: MouseEvent | KeyboardEvent) => void;
  drag: string | null;
  setDrag: (id: string | null) => void;
  others: Space[];
}) {
  const open = openUrls.value.has(r.url);
  const label = t(open ? "actionGoTo" : "actionOpen", [r.title]);
  return (
    <div
      class={"row resource" + (open ? " is-open" : "") + (checked ? " is-selected" : "")}
      role="button"
      tabIndex={0}
      title={label + " — " + t("copyHint")}
      aria-label={label}
      draggable
      onDragStart={(e) => {
        e.dataTransfer?.setData("text/uri-list", r.url);
        setDrag(r.id);
      }}
      onDragEnd={() => setDrag(null)}
      onDragOver={(e) => {
        if (drag && drag !== r.id) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!drag || drag === r.id) return;
        e.preventDefault();
        e.stopPropagation();
        void placeResource(s, drag, sectionId, r.id);
        setDrag(null);
      }}
      onClick={(e) => {
        const el = e.target as HTMLElement;
        if (el.closest(".row-actions, .check")) return;
        if (e.shiftKey) return pick(r.id, e);
        openResource(s, r, e.metaKey || e.ctrlKey);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        if ((e.target as HTMLElement).closest(".row-actions, .check")) return;
        e.preventDefault();
        openResource(s, r, e.metaKey || e.ctrlKey);
      }}
    >
      <input
        type="checkbox"
        class="check"
        checked={checked}
        aria-label={t("selectItem", [r.title])}
        onClick={(e) => {
          e.stopPropagation();
          pick(r.id, e);
        }}
      />
      <span class="row-icon">
        <Favicon url={r.url} />
      </span>
      <span class="details">
        <strong>{r.title}</strong>
        <small>{r.description ? r.description : hostOf(r.url)}</small>
      </span>
      {open && <span class="badge open">{t("stateOpen")}</span>}
      <span class="row-actions">
        <button
          class="btn-icon"
          title={t("copyLink")}
          aria-label={t("copyLink")}
          onClick={() => void copyLink(r.url)}
        >
          <CopyIcon />
        </button>
        <button
          class="btn-icon"
          title={t("editResource")}
          aria-label={t("editResource")}
          onClick={() => void editResource(s, r.id)}
        >
          <EditIcon />
        </button>
        <Menu label={t("moveToSpace")} icon={<MoveIcon />} buttonClass="btn-icon">
          <MenuLabel>{t("moveToSpace")}</MenuLabel>
          <div class="menu-scroll">
            {others.map((x) => (
              <button key={x.id} role="menuitem" onClick={() => void moveResourcesTo(s, [r.id], x)}>
                <span class="color-dot" data-color={x.color || ""} aria-hidden="true" />
                <span class="menu-text">{x.name}</span>
                {isOpen(x) && <span class="menu-hint">{t("stateOpen")}</span>}
              </button>
            ))}
          </div>
        </Menu>
        <button
          class="btn-icon danger"
          title={t("deleteResource")}
          aria-label={t("deleteResource")}
          onClick={() => void removeResources(s, [r.id])}
        >
          <TrashIcon />
        </button>
      </span>
    </div>
  );
}
