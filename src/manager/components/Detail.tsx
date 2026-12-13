import { Fragment, type ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import {
  groupRuns,
  parseLazy,
  realURL,
  t,
  versions,
  withGroups,
  type Color,
  type Snapshot,
  type Space,
  type Tab,
} from "../../model.ts";
import type { TabRef } from "../../messages.ts";
import {
  MODES,
  chooseWindow,
  closeWindow,
  liveTabs,
  foldedGroups,
  liveGroups,
  toggleGroup,
  canOpenHere,
  choose,
  closeLiveTab,
  contentResults,
  focusItem,
  looseResults,
  settings,
  special,
  split,
  type Mode,
  copyLink,
  current,
  focusTab,
  focusWindow,
  latest,
  linkAll,
  linkWindow,
  mode,
  moveTabTo,
  openHere,
  openVersion,
  ownWindow,
  paused,
  preview,
  query,
  places,
  removeSavedTab,
  results,
  selectedWindow,
  spaces,
  status,
  storageError,
  suggestions,
  tabCount,
  version,
  viewOf,
  windows,
  recentOpen,
  recentTabs,
  historyHits,
  openPage,
  openUrls,
  lazyBase,
  draggedTabs,
} from "../store.ts";
import { hostOf } from "../../favicon.ts";
import { windowLabel } from "../live.ts";
import { GroupHead, Row, stateLabel } from "./TabRow.tsx";
import { GroupMenu, TabMenu } from "./Control.tsx";
import { minimizeWindow, newTabIn } from "../control.ts";
import { ResourcesView } from "./Resources.tsx";
import { NotesView } from "./Notes.tsx";
import { MyTasksView, TasksView } from "./Tasks.tsx";
import {
  arrangeTabs,
  copyLinks,
  closeTabs,
  editDescription,
  editProperty,
  moveGroup,
  moveMany,
  openResource,
  saveAsResources,
  suspendTabs,
  mailLinks,
  toggleMute,
  askMerge,
  canSplit,
  mergeHere,
  splitFrom,
  splitInTwo,
  splitTabs,
  canReorder,
  reorderTabs,
} from "../content.ts";
import {
  CloseIcon,
  CopyIcon,
  ExternalIcon,
  MinimizeIcon,
  PlusIcon,
  HistoryIcon,
  LayersIcon,
  MoveIcon,
  PowerIcon,
  SaveIcon,
  SpeakerIcon,
  SplitIcon,
  WindowIcon,
  BookmarkIcon,
  NoteIcon,
  CheckIcon,
  MergeIcon,
  SplitWindowIcon,
} from "./Icons.tsx";
import { Menu, MenuLabel, MenuSep } from "./Menu.tsx";
import { SpaceMenuItems, type SpaceHandles } from "./SpaceMenu.tsx";

const stamp = (time: number) =>
  new Date(time).toLocaleString(undefined, { dateStyle: "short", timeStyle: "medium" });
export interface DetailHandles extends SpaceHandles {
  saveWindow: (windowId: number) => void;
  closeUnsaved: (windowId: number, tabs: number) => void;
}

interface FrameProps {
  name: string;
  meta: string;
  color?: Color;
  commands?: ComponentChildren;
  /** Description and property fields under the title. */
  about?: ComponentChildren;
  switcher?: boolean;
  /** Item counts shown in the view switcher. */
  counts?: Partial<Record<Mode, number>>;
  pausedNotice?: boolean;
  /** Show link suggestions: every window, or only this one. */
  links?: number | "all";
  children: ComponentChildren;
}
// Unsaved windows whose pages match a saved workspace, with one-click linking.
function LinkBanner({ only }: { only?: number }) {
  const all = suggestions.value;
  const list = only === undefined ? all : all.filter((x) => x.windowId === only);
  if (!list.length) return null;
  const ws = windows.value;
  const byId = new Map(spaces.value.map((s) => [s.id, s]));
  const nameOf = (id: number) => {
    const w = ws.find((x) => x.windowId === id);
    return w ? windowLabel(w, (n) => t("plusMore", [n]), t("emptyWindow")) : "";
  };
  return (
    <div class="link-banner" role="region" aria-label={t("linkTitle")}>
      <div class="link-head">
        <LayersIcon />
        <div>
          <strong>{t("linkTitle")}</strong>
          <p>{t("linkHint")}</p>
        </div>
        {list.length > 1 && (
          <button class="btn btn-primary" onClick={linkAll}>
            {t("linkAll")}
          </button>
        )}
      </div>
      <ul class="link-list">
        {list.map((x) => {
          const s = byId.get(x.spaceId);
          if (!s) return null;
          return (
            <li key={x.windowId + ":" + x.spaceId}>
              <span>
                {t("linkRow", [nameOf(x.windowId), s.name, String(x.shared), String(x.total)])}
              </span>
              <button class="btn" onClick={() => linkWindow(s, x.windowId)}>
                {t("link")}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// The detail pane: header, commands, optional Tabs/History switcher, content and messages.
function Frame({
  name,
  meta,
  color,
  commands,
  about,
  switcher = false,
  counts = {},
  pausedNotice = false,
  links = "all",
  children,
}: FrameProps) {
  const label: Record<Mode, string> = {
    tabs: t("tabsView"),
    resources: t("resourcesView"),
    notes: t("notesView"),
    tasks: t("tasksView"),
    history: t("historyView"),
  };
  return (
    <main class="detail">
      <header class="detail-header">
        <div class="detail-title">
          <h1 id="name">
            {color && <span class="color-dot title-dot" data-color={color} aria-hidden="true" />}
            {name}
          </h1>
          <p id="meta">{meta}</p>
          {about}
        </div>
        <div class="commands">{commands}</div>
      </header>
      {links !== undefined && <LinkBanner only={links === "all" ? undefined : links} />}
      <div class="view-bar" hidden={!switcher}>
        <div id="switcher" class="segmented" hidden={!switcher} role="group">
          {MODES.map((m) => (
            <button
              key={m}
              id={m + "Btn"}
              aria-pressed={mode.value === m}
              onClick={(e) => {
                // ⌘/Ctrl-click shows the view beside the current one.
                if ((e.metaKey || e.ctrlKey) && m !== mode.value) split.value = m;
                else mode.value = m;
                preview.value = null;
              }}
            >
              {label[m]}
              {!!counts[m] && (
                <span class="seg-count" aria-hidden="true">
                  {counts[m]}
                </span>
              )}
            </button>
          ))}
        </div>
        <button
          class={"btn-icon split-toggle" + (split.value ? " is-on" : "")}
          aria-pressed={!!split.value}
          title={t("splitView")}
          aria-label={t("splitView")}
          onClick={() => {
            split.value = split.value ? null : mode.value === "resources" ? "tabs" : "resources";
          }}
        >
          <SplitIcon />
        </button>
      </div>
      <p id="paused" class="notice" role="alert" hidden={!pausedNotice}>
        {t("pausedNotice")}
      </p>
      <section id="content" class="content" aria-label={t("contentLabel")}>
        {children}
      </section>
      <p id="storageError" class="error" role="alert">
        {storageError.value}
      </p>
      <p
        id="status"
        class={"status" + (status.value.error ? " error" : "")}
        role="status"
        aria-live="polite"
      >
        {status.value.text}
      </p>
    </main>
  );
}

export function Detail({ handles }: { handles: () => DetailHandles | null }) {
  if (query.value.trim()) return <SearchView />;
  if (recentOpen.value) return <RecentView />;
  if (special.value === "tasks")
    return (
      <Frame name={t("myTasks")} meta={t("myTasksMeta")} links={undefined}>
        <MyTasksView />
      </Frame>
    );
  if (special.value === "all") return <AllWindowsView handles={handles} />;
  const win = selectedWindow.value;
  if (win !== null) return <WindowView windowId={win} handles={handles} />;
  const s = current.value;
  if (!s)
    return (
      <Frame name={t("library")} meta={t("noWorkspaces")}>
        <p class="empty">{t("emptyLibrary")}</p>
      </Frame>
    );
  return <WorkspaceView s={s} handles={handles} />;
}

function CopyAction({ url }: { url: string }) {
  return (
    <button
      class="btn-icon"
      title={t("copyLink")}
      aria-label={t("copyLink")}
      onClick={() => void copyLink(url)}
    >
      <CopyIcon />
    </button>
  );
}

// A drag of live tabs from this same window may reorder them.
const sameWindow = (windowId: number | null) => {
  const d = draggedTabs.value;
  return (
    !!d && d.group === undefined && windowId !== null && d.window === windowId && canReorder(d.refs)
  );
};
// "Move to…": every other open window or workspace, the closed workspaces, or a new window.
function MoveAction({
  from,
  title,
  windowId,
  spaceId,
  button = "btn-icon",
  done,
  group,
}: {
  from: TabRef | TabRef[];
  title: string;
  button?: string;
  done?: () => void;
  /** The name of the browser tab group `from` holds: the group moves whole and stays one. */
  group?: string;
  /** The window the tab is in, if live. */
  windowId?: number | null;
  /** The workspace the tab belongs to, if any. */
  spaceId?: string;
}) {
  const list = places.value.filter(
    (p) =>
      !("id" in p.to && p.to.id === spaceId) && !("windowId" in p.to && p.to.windowId === windowId),
  );
  const open = list.filter((p) => p.open);
  const closed = list.filter((p) => !p.open);
  // Live tabs can also leave for a new window beside this one (split).
  const refsList = Array.isArray(from) ? from : [from];
  const liveIds = refsList.every((r) => "tabId" in r)
    ? refsList.map((r) => (r as { tabId: number }).tabId)
    : [];
  const item = (p: (typeof list)[number]) => (
    <button
      key={p.key}
      role="menuitem"
      onClick={() => {
        if (group !== undefined) moveGroup(refsList, p.to, group, p.name);
        else if (Array.isArray(from)) moveMany(from, p.to, p.name);
        else moveTabTo(from, title, p);
        done?.();
      }}
    >
      {"windowId" in p.to ? (
        <WindowIcon size={14} />
      ) : (
        <span class="color-dot" data-color={p.color || ""} aria-hidden="true" />
      )}
      <span class="menu-text">{p.name}</span>
    </button>
  );
  const label = group !== undefined ? t("moveGroupTo", [group || t("unnamedGroup")]) : t("moveTo");
  return (
    <Menu
      label={label}
      icon={
        button === "btn-icon" ? (
          <MoveIcon />
        ) : (
          <>
            <MoveIcon />
            <span>{label}</span>
          </>
        )
      }
      buttonClass={button}
    >
      <div class="menu-scroll">
        {open.length > 0 && <MenuLabel>{t("moveToWindows")}</MenuLabel>}
        {open.map(item)}
        {closed.length > 0 && <MenuLabel>{t("moveToSaved")}</MenuLabel>}
        {closed.map(item)}
      </div>
      <MenuSep />
      <button
        role="menuitem"
        onClick={() => {
          if (group !== undefined) moveGroup(refsList, { newWindow: true }, group, t("moveToNew"));
          else if (Array.isArray(from)) moveMany(from, { newWindow: true }, t("moveToNew"));
          else moveTabTo(from, title, "new");
          done?.();
        }}
      >
        <span class="menu-spacer" />
        <span>{t("moveToNew")}</span>
      </button>
      {group === undefined && liveIds.length > 0 && windowId != null && (
        <button
          role="menuitem"
          onClick={() => {
            splitTabs(windowId, liveIds);
            done?.();
          }}
        >
          <SplitWindowIcon />
          <span>{t("splitBeside")}</span>
        </button>
      )}
      {!Array.isArray(from) && "tabId" in from && windowId != null && (
        <button
          role="menuitem"
          title={t("splitHereHint")}
          onClick={() => splitFrom(windowId, from.tabId)}
        >
          <span class="menu-spacer" />
          <span>{t("splitHere")}</span>
        </button>
      )}
    </Menu>
  );
}

// Beside a group's head: "Move group to…" for the whole group, and the live group's own menu.
function GroupActions({
  refs,
  name,
  windowId,
  spaceId,
  gid,
}: {
  refs: TabRef[];
  name: string;
  windowId?: number | null;
  spaceId?: string;
  /** The live browser group, when the group is open in a window. */
  gid?: number;
}) {
  return (
    <>
      {refs.length > 0 && (
        <MoveAction from={refs} title={name} windowId={windowId} spaceId={spaceId} group={name} />
      )}
      {gid !== undefined && gid >= 0 && <GroupMenu gid={gid} />}
    </>
  );
}
// A group's head dragged: every tab of the group goes along, and the group stays one.
const dragGroup = (refs: TabRef[], name: string, from: string | null, window: number | null) => {
  if (refs.length) draggedTabs.value = { refs, title: name, from, window, group: name };
};
const liveRefs = (tabs: { id?: number }[]): TabRef[] =>
  tabs.flatMap((x) => (x.id !== undefined ? [{ tabId: x.id }] : []));

// The search box focused while empty: the tabs used last, in every window, as Workona shows.
// Enter switches to the first one, so search then Enter goes back to the previous page.
function RecentView() {
  const tabs = recentTabs.value;
  const where = (tab: chrome.tabs.Tab) => {
    const w = windows.value.find((x) => x.windowId === tab.windowId);
    return w?.space ? w.space.name : t("unsavedWindow");
  };
  return (
    <Frame name={t("recentTabs")} meta={t("recentTabsMeta")}>
      {!tabs.length && <p class="empty">{t("noRecentTabs")}</p>}
      {tabs.map((tab) => {
        const url = realURL(tab, lazyBase)!;
        const title = tab.title || hostOf(url);
        return (
          <Row
            key={"r" + tab.id}
            title={title}
            subtitle={hostOf(url) + " · " + where(tab)}
            url={url}
            label={t("actionGoTo", [title])}
            state="open"
            onActivate={() => {
              recentOpen.value = false;
              focusTab(tab);
            }}
            actions={<CopyAction url={url} />}
          />
        );
      })}
    </Frame>
  );
}
const KIND_ICON = { resource: <BookmarkIcon />, note: <NoteIcon />, task: <CheckIcon /> };
function SearchView() {
  const q = query.value.trim();
  const hits = results.value;
  const extra = contentResults.value;
  const loose = looseResults.value;
  const known = new Set([...hits.map((h) => h.tab.url), ...loose.map((x) => x.entry.url)]);
  const past = historyHits.value.filter((x) => !known.has(x.url!));
  const total = hits.length + extra.length + loose.length + past.length;
  const meta = !total
    ? t("noResults", [q])
    : total === 1
      ? t("resultOne", [q])
      : t("resultMany", [String(total), q]);
  const views = new Map<string, ReturnType<typeof viewOf>>();
  return (
    <Frame name={t("searchTitle")} meta={meta}>
      {hits.map((r) => {
        if (!views.has(r.space.id)) views.set(r.space.id, viewOf(r.space, latest(r.space)));
        const state = views.get(r.space.id)!.states[r.index];
        return (
          <Row
            key={r.space.id + ":" + r.index}
            title={r.tab.title}
            subtitle={
              r.host +
              " · " +
              r.space.name +
              (r.tab.group !== undefined && latest(r.space).groups?.[r.tab.group]?.title
                ? " · " + latest(r.space).groups![r.tab.group].title
                : "")
            }
            url={r.tab.url}
            label={t("inWorkspace", [stateLabel(state, r.tab.title), r.space.name])}
            state={state}
            onActivate={() =>
              openVersion(r.space, { time: r.time, tabs: latest(r.space).tabs }, r.index)
            }
            actions={<CopyAction url={r.tab.url} />}
          />
        );
      })}
      {loose.length > 0 && <h2 class="group-title">{t("openTabsElsewhere")}</h2>}
      {loose.map(({ tab, entry }) => (
        <Row
          key={"w" + tab.id}
          title={entry.title}
          subtitle={hostOf(entry.url) + " · " + t("unsavedWindow")}
          url={entry.url}
          label={t("actionGoTo", [entry.title])}
          state="open"
          onActivate={() => focusTab(tab)}
          actions={<CopyAction url={entry.url} />}
        />
      ))}
      {extra.length > 0 && <h2 class="group-title">{t("inContent")}</h2>}
      {extra.map((h) => (
        <Row
          key={h.kind + h.id}
          title={h.title}
          subtitle={t("kind_" + h.kind) + (h.detail ? " · " + h.detail : "")}
          url={h.url}
          icon={h.url ? undefined : KIND_ICON[h.kind]}
          label={h.title}
          onActivate={() => {
            const r =
              h.kind === "resource" && h.space
                ? h.space.resources?.flatMap((x) => x.items).find((x) => x.id === h.id)
                : undefined;
            if (r && h.space) return openResource(h.space, r);
            focusItem.value = h.id;
            if (h.space) choose(h.space.id, h.kind === "note" ? "notes" : "tasks");
            else special.value = "tasks";
            query.value = "";
          }}
          actions={h.url ? <CopyAction url={h.url} /> : undefined}
        />
      ))}
      {past.length > 0 && <h2 class="group-title">{t("fromHistory")}</h2>}
      {past.map((h) => {
        const url = h.url!;
        const title = h.title || hostOf(url);
        return (
          <Row
            key={"h" + h.id}
            title={title}
            subtitle={
              hostOf(url) +
              (h.lastVisitTime ? " · " + new Date(h.lastVisitTime).toLocaleDateString() : "")
            }
            url={url}
            label={t(openUrls.value.has(url) ? "actionGoTo" : "actionOpen", [title])}
            state={openUrls.value.has(url) ? "open" : undefined}
            onActivate={() => openPage(url)}
            actions={<CopyAction url={url} />}
          />
        );
      })}
    </Frame>
  );
}

function WindowView({
  windowId,
  handles,
}: {
  windowId: number;
  handles: () => DetailHandles | null;
}) {
  const w = windows.value.find((x) => x.windowId === windowId);
  if (!w)
    return (
      <Frame name={t("unsavedWindow")} meta={t("windowGone")}>
        <p class="empty">{t("windowGone")}</p>
      </Frame>
    );
  const here = windowId === ownWindow.value;
  const label = windowLabel(w, (n) => t("plusMore", [n]), t("emptyWindow"));
  const rows = w.items;
  const grouped = withGroups(
    rows,
    liveGroups.value.filter((g) => g.windowId === windowId),
  );
  const runs = groupRuns(grouped.tabs);
  return (
    <Frame
      name={label}
      meta={t("windowMeta", [tabCount(w.entries.length)])}
      links={windowId}
      commands={
        here ? (
          <>
            <button class="btn" onClick={() => void askMerge(windowId)}>
              <MergeIcon />
              <span>{t("mergeHere")}</span>
            </button>
            <button class="btn" disabled={!canSplit(windowId)} onClick={() => splitInTwo(windowId)}>
              <SplitWindowIcon />
              <span>{t("splitInTwo")}</span>
            </button>
          </>
        ) : (
          <>
            <button class="btn btn-primary" onClick={() => handles()?.saveWindow(windowId)}>
              <SaveIcon />
              <span>{t("saveAsWorkspace")}</span>
            </button>
            <button class="btn" onClick={() => void mergeHere(windowId)}>
              <MergeIcon />
              <span>{t("mergeIntoThis")}</span>
            </button>
            <button class="btn" onClick={() => focusWindow(windowId)}>
              {t("goToWindow")}
            </button>
            <button class="btn" onClick={() => handles()?.closeUnsaved(windowId, w.entries.length)}>
              <PowerIcon />
              <span>{t("closeWindow")}</span>
            </button>
          </>
        )
      }
    >
      <p class="hint">{here ? t("saveHereHint") : t("saveFromThere")}</p>
      {rows.map(({ tab, entry }, i) => {
        const g = grouped.tabs[i].group;
        const group = g !== undefined ? grouped.groups[g] : undefined;
        const run = runs.get(i);
        let start = i;
        while (!runs.has(start) && start > 0) start--;
        const foldKey = "w" + windowId + ":" + (rows[start]?.tab.groupId ?? start);
        const gid = rows[start]?.tab.groupId;
        const groupRefs = run ? liveRefs(rows.slice(i, i + run.count).map((r) => r.tab)) : [];
        const groupName = run ? grouped.groups[run.group].title : "";
        const head = run && (
          <GroupHead
            group={grouped.groups[run.group]}
            count={run.count}
            folded={foldedGroups.value.has(foldKey)}
            onToggle={() => toggleGroup(foldKey)}
            actions={
              <GroupActions refs={groupRefs} name={groupName} windowId={windowId} gid={gid} />
            }
            onDragStart={() => dragGroup(groupRefs, groupName, null, windowId)}
          />
        );
        if (group && foldedGroups.value.has(foldKey))
          return <Fragment key={tab.id ?? i}>{head}</Fragment>;
        return (
          <Fragment key={tab.id ?? i}>
            {head}
            <Row
              group={group}
              title={entry.title}
              subtitle={hostOf(entry.url) + (tab.pinned ? " · " + t("pinned") : "")}
              url={entry.url}
              label={t("actionGoTo", [entry.title])}
              state="open"
              onActivate={() => focusTab(tab)}
              onDragStart={() => {
                if (tab.id === undefined) return;
                draggedTabs.value = {
                  refs: [{ tabId: tab.id }],
                  title: entry.title,
                  from: null,
                  window: windowId,
                };
              }}
              drop={
                tab.id !== undefined
                  ? {
                      accept: () => sameWindow(windowId),
                      onDrop: () => {
                        const d = draggedTabs.value;
                        if (d) reorderTabs(d.refs, tab.id as number);
                      },
                    }
                  : undefined
              }
              actions={
                <>
                  <CopyAction url={entry.url} />
                  {tab.id !== undefined && (
                    <MoveAction from={{ tabId: tab.id }} title={entry.title} windowId={windowId} />
                  )}
                  <TabMenu tabs={[tab]} />
                  {tab.id !== undefined && (
                    <button
                      class="btn-icon danger"
                      title={t("closeTab")}
                      aria-label={t("closeTab")}
                      onClick={() => closeLiveTab(tab.id as number, entry.title)}
                    >
                      <CloseIcon />
                    </button>
                  )}
                </>
              }
            />
          </Fragment>
        );
      })}
    </Frame>
  );
}

// Every window and its tabs on one page: the browser's control panel. Tabs can be picked across
// windows and handled together; each window, group and tab has its own controls.
function AllWindowsView({ handles }: { handles: () => DetailHandles | null }) {
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const all = windows.value;
  const live = new Map(liveTabs.value.map((x) => [x.id, x]));
  const chosen = [...picked].map((id) => live.get(id)).filter((x): x is chrome.tabs.Tab => !!x);
  const total = all.reduce((n, w) => n + w.items.length, 0);
  const toggle = (id: number) => {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  };
  return (
    <Frame
      name={t("allWindows")}
      meta={t("allWindowsMeta", [String(all.length), tabCount(total)])}
      links={undefined}
    >
      {chosen.length > 0 && (
        <div
          class="bulk-bar"
          role="toolbar"
          aria-label={t("selectedTabs", [tabCount(chosen.length)])}
        >
          <span class="bulk-count">{t("selectedTabs", [tabCount(chosen.length)])}</span>
          <MoveAction
            from={chosen.map((x) => ({ tabId: x.id! }))}
            title=""
            button="btn"
            windowId={
              chosen.every((x) => x.windowId === chosen[0].windowId) ? chosen[0].windowId : null
            }
            done={() => setPicked(new Set())}
          />
          <TabMenu
            tabs={chosen}
            label={t("selectedActions")}
            button="btn"
            icon={<span>{t("actions")}</span>}
          />
          <button class="btn" onClick={() => setPicked(new Set())}>
            {t("clearSelection")}
          </button>
        </div>
      )}
      {all.map((w) => {
        const grouped = withGroups(
          w.items,
          liveGroups.value.filter((g) => g.windowId === w.windowId),
        );
        const runs = groupRuns(grouped.tabs);
        const name = w.space
          ? w.space.name
          : windowLabel(w, (n) => t("plusMore", [n]), t("emptyWindow"));
        const here = w.windowId === ownWindow.value;
        const ids = w.items.map((x) => x.tab.id!).filter((x) => x !== undefined);
        const allPicked = ids.length > 0 && ids.every((id) => picked.has(id));
        return (
          <section class="window-block" key={w.windowId} aria-label={name}>
            <header class="window-head">
              <input
                type="checkbox"
                class="check"
                checked={allPicked}
                disabled={!ids.length}
                aria-label={t("selectWindowTabs", [name])}
                onClick={() => {
                  const next = new Set(picked);
                  for (const id of ids)
                    if (allPicked) next.delete(id);
                    else next.add(id);
                  setPicked(next);
                }}
              />
              <button
                class="window-name"
                onClick={() => (w.space ? choose(w.space.id) : chooseWindow(w.windowId))}
                title={t("showWindowPage", [name])}
              >
                {w.space ? (
                  <span class="color-dot" data-color={w.space.color || ""} aria-hidden="true" />
                ) : (
                  <WindowIcon size={14} />
                )}
                <strong>{name}</strong>
              </button>
              <small class="window-meta">
                {tabCount(w.items.length)}
                {here ? " · " + t("thisWindow") : w.focused ? " · " + t("focusedWindow") : ""}
              </small>
              <span class="window-actions">
                {!here && (
                  <button
                    class="btn-icon"
                    title={t("goToWindow")}
                    aria-label={t("goToWindow")}
                    onClick={() => focusWindow(w.windowId)}
                  >
                    <ExternalIcon />
                  </button>
                )}
                <button
                  class="btn-icon"
                  title={t("newTabHere")}
                  aria-label={t("newTabHere")}
                  onClick={() => newTabIn(w.windowId)}
                >
                  <PlusIcon />
                </button>
                {!here && (
                  <button
                    class="btn-icon"
                    title={t("minimizeWindow")}
                    aria-label={t("minimizeWindow")}
                    onClick={() => minimizeWindow(w.windowId)}
                  >
                    <MinimizeIcon />
                  </button>
                )}
                {!w.space && (
                  <button
                    class="btn-icon"
                    title={t("saveAsWorkspace")}
                    aria-label={t("saveAsWorkspace")}
                    onClick={() => handles()?.saveWindow(w.windowId)}
                  >
                    <SaveIcon />
                  </button>
                )}
                {!here && (
                  <button
                    class="btn-icon danger"
                    title={t("closeWindow")}
                    aria-label={t("closeWindow")}
                    onClick={() =>
                      w.space
                        ? closeWindow(w.space)
                        : handles()?.closeUnsaved(w.windowId, w.entries.length)
                    }
                  >
                    <PowerIcon />
                  </button>
                )}
              </span>
            </header>
            {w.items.map(({ tab, entry }, i) => {
              const g = grouped.tabs[i].group;
              const group = g !== undefined ? grouped.groups[g] : undefined;
              const run = runs.get(i);
              let start = i;
              while (!runs.has(start) && start > 0) start--;
              const gid = w.items[start]?.tab.groupId;
              const foldKey = "all:" + w.windowId + ":" + (gid ?? start);
              const groupRefs = run
                ? liveRefs(w.items.slice(i, i + run.count).map((x) => x.tab))
                : [];
              const groupName = run ? grouped.groups[run.group].title : "";
              const head = run && (
                <GroupHead
                  group={grouped.groups[run.group]}
                  count={run.count}
                  folded={foldedGroups.value.has(foldKey)}
                  onToggle={() => toggleGroup(foldKey)}
                  actions={
                    <GroupActions
                      refs={groupRefs}
                      name={groupName}
                      windowId={w.windowId}
                      spaceId={w.space?.id}
                      gid={gid}
                    />
                  }
                  onDragStart={() =>
                    dragGroup(groupRefs, groupName, w.space?.id ?? null, w.windowId)
                  }
                />
              );
              if (group && foldedGroups.value.has(foldKey))
                return <Fragment key={tab.id ?? i}>{head}</Fragment>;
              const pending = !!parseLazy(lazyBase, tab.pendingUrl || tab.url);
              const flags = [
                tab.active ? t("activeTab") : "",
                tab.pinned ? t("pinned") : "",
                tab.discarded ? t("suspendedTab") : "",
                tab.audible && !tab.mutedInfo?.muted ? t("playingSound") : "",
                tab.mutedInfo?.muted ? t("mutedTab") : "",
              ].filter(Boolean);
              return (
                <Fragment key={tab.id ?? i}>
                  {head}
                  <Row
                    group={group}
                    title={entry.title}
                    subtitle={[hostOf(entry.url), ...flags].join(" · ")}
                    url={entry.url}
                    label={t("actionGoTo", [entry.title])}
                    state={pending ? "pending" : "open"}
                    selected={tab.id !== undefined && picked.has(tab.id)}
                    check={
                      tab.id !== undefined
                        ? {
                            checked: picked.has(tab.id),
                            toggle: () => toggle(tab.id!),
                            title: entry.title,
                          }
                        : undefined
                    }
                    onActivate={() => focusTab(tab)}
                    onDragStart={() => {
                      if (tab.id === undefined) return;
                      draggedTabs.value = {
                        refs: [{ tabId: tab.id }],
                        title: entry.title,
                        from: w.space?.id ?? null,
                        window: w.windowId,
                      };
                    }}
                    actions={
                      <>
                        <CopyAction url={entry.url} />
                        {tab.id !== undefined && (
                          <MoveAction
                            from={{ tabId: tab.id }}
                            title={entry.title}
                            windowId={w.windowId}
                            spaceId={w.space?.id}
                          />
                        )}
                        <TabMenu tabs={[tab]} />
                        {tab.id !== undefined && (
                          <button
                            class="btn-icon danger"
                            title={t("closeTab")}
                            aria-label={t("closeTab")}
                            onClick={() => closeLiveTab(tab.id as number, entry.title)}
                          >
                            <CloseIcon />
                          </button>
                        )}
                      </>
                    }
                  />
                </Fragment>
              );
            })}
          </section>
        );
      })}
    </Frame>
  );
}

function About({ s }: { s: Space }) {
  const props = (s.props ?? []).map((p, i) => ({ p, i })).filter(({ p }) => !p.hidden);
  if (!s.description && !props.length) return null;
  return (
    <div class="about">
      {s.description && (
        <button
          class="description"
          title={t("editDescription")}
          onClick={() => void editDescription(s)}
        >
          {s.description}
        </button>
      )}
      {props.length > 0 && (
        <div class="props">
          {props.map(({ p, i }) => (
            <button
              key={i}
              class="chip prop"
              title={t("editProperty")}
              onClick={() => void editProperty(s, i)}
            >
              <span class="prop-label">{p.label}</span>
              <span>{p.value || "—"}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
function WorkspaceView({ s, handles }: { s: Space; handles: () => DetailHandles | null }) {
  const v = version(s);
  const view = viewOf(s, v);
  const { windowId, states } = view;
  const count = (k: string) => states.filter((x) => x === k).length;
  const meta =
    tabCount(v.tabs.length) +
    " · " +
    (windowId === null
      ? t("closedSaved")
      : t("liveCounts", [String(count("open")), String(count("pending"))]) +
        (count("saved") ? " · " + t("notInWindow", [String(count("saved"))]) : "")) +
    (s.archived ? " · " + t("archived") : "");
  const onTabs = mode.value === "tabs" || mode.value === "history";
  const listing = mode.value === "history" && preview.value === null;
  const missing = count("saved"),
    waiting = count("pending");
  const here = windowId !== null && windowId === ownWindow.value;
  const latestShown = preview.value === null;
  const restoreHidden = !onTabs || listing || !v.tabs.length || (here && !missing);
  const restoreText =
    windowId === null
      ? t(latestShown ? "openWorkspace" : "openSession")
      : missing
        ? t("addTabs", [tabCount(missing)])
        : t("goToWindow");
  const loadAllHidden = !onTabs || listing || !v.tabs.length || !(missing || waiting);
  // A closed workspace whose pages are already open in a window: linking comes first, so the
  // primary action never opens the same pages twice.
  const match = windowId === null ? suggestions.value.find((x) => x.spaceId === s.id) : undefined;
  const matchWindow = match && windows.value.find((w) => w.windowId === match.windowId);
  // The setting "open in this window" makes that the primary way to open a closed workspace.
  const openHereFirst =
    settings.value.openMode === "here" && canOpenHere.value && windowId === null && latestShown;
  const commands = (
    <>
      {match && matchWindow && !listing && (
        <button id="link" class="btn btn-primary" onClick={() => linkWindow(s, match.windowId)}>
          {t("linkToWindow", [
            windowLabel(matchWindow, (n) => t("plusMore", [n]), t("emptyWindow")),
          ])}
        </button>
      )}
      <button
        id="restore"
        class={"btn" + (match || openHereFirst ? "" : " btn-primary")}
        hidden={restoreHidden}
        onClick={() => openVersion(s, v)}
      >
        {restoreText}
      </button>
      <button
        id="loadAll"
        class="btn"
        hidden={loadAllHidden}
        onClick={() => openVersion(s, v, undefined, true)}
      >
        {t("loadAll")}
      </button>
      {windowId === null && !listing && latestShown && v.tabs.length > 0 && canOpenHere.value && (
        <button
          id="openHere"
          class={"btn" + (openHereFirst && !match ? " btn-primary" : "")}
          title={t("openHereHint")}
          onClick={() => openHere(s)}
        >
          {t("openHere")}
        </button>
      )}
      <Menu label={t("moreActions")}>
        <SpaceMenuItems s={s} handles={handles()} />
      </Menu>
    </>
  );
  const counts: Partial<Record<Mode, number>> = {
    resources: (s.resources ?? []).reduce((n, x) => n + x.items.length, 0),
    notes: (s.notes ?? []).reduce((n, x) => n + x.notes.length, 0),
    tasks: (s.tasks ?? []).filter((x) => !x.done).length,
  };
  const panel = (m: Mode) =>
    m === "resources" ? (
      <ResourcesView s={s} />
    ) : m === "notes" ? (
      <NotesView s={s} />
    ) : m === "tasks" ? (
      <TasksView s={s} />
    ) : m === "history" && preview.value === null ? (
      versions(s).map((ver) => (
        <Row
          key={ver.time}
          title={stamp(ver.time)}
          subtitle={
            tabCount(ver.tabs.length) +
            (ver.time === s.current.time ? " · " + t("currentSession") : "")
          }
          icon={<HistoryIcon />}
          label={t("viewSession", [stamp(ver.time), tabCount(ver.tabs.length)])}
          onActivate={() => {
            preview.value = ver.time;
          }}
        />
      ))
    ) : (
      <TabsPanel key={s.id + ":" + v.time} s={s} v={v} view={view} latestShown={latestShown} />
    );
  const second = split.value && split.value !== mode.value ? split.value : null;
  return (
    <Frame
      name={s.name}
      meta={meta}
      color={s.color}
      commands={commands}
      about={<About s={s} />}
      switcher
      counts={counts}
      pausedNotice={paused.value[s.id] !== undefined}
    >
      {second ? (
        <div class="split">
          <div class="split-pane">{panel(mode.value)}</div>
          <div class="split-pane">
            <div class="split-head">
              <select
                aria-label={t("splitView")}
                value={second}
                onChange={(e) => {
                  split.value = (e.target as HTMLSelectElement).value as Mode;
                }}
              >
                {MODES.filter((m) => m !== mode.value).map((m) => (
                  <option key={m} value={m}>
                    {t(m + "View")}
                  </option>
                ))}
              </select>
              <button
                class="btn-icon"
                title={t("closeSplit")}
                aria-label={t("closeSplit")}
                onClick={() => {
                  split.value = null;
                }}
              >
                <CloseIcon />
              </button>
            </div>
            {panel(second)}
          </div>
        </div>
      ) : (
        panel(mode.value)
      )}
    </Frame>
  );
}
// The tabs of a layout, with selection (checkboxes, Shift for a range) and bulk actions, and a
// menu to sort, close duplicates, suspend or save every tab as a resource.
function TabsPanel({
  s,
  v,
  view,
  latestShown,
}: {
  s: Space;
  v: Snapshot;
  view: ReturnType<typeof viewOf>;
  latestShown: boolean;
}) {
  const { windowId, states } = view;
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [last, setLast] = useState<number | null>(null);
  const toggle = (i: number, range: boolean) => {
    const next = new Set(picked);
    if (range && last !== null)
      for (let k = Math.min(last, i); k <= Math.max(last, i); k++) next.add(k);
    else if (next.has(i)) next.delete(i);
    else next.add(i);
    setPicked(next);
    setLast(i);
  };
  const chosen = [...picked].filter((i) => v.tabs[i]).sort((a, b) => a - b);
  const pages = (idx: number[]) => idx.map((i) => v.tabs[i] as Tab);
  const refs = (idx: number[]): TabRef[] =>
    idx
      .map((i) => {
        const live = view.tabs[i];
        return live?.id !== undefined ? { tabId: live.id } : { id: s.id, time: v.time, index: i };
      })
      // Saved tabs move from the end so the remaining indexes stay valid.
      .reverse();
  const allChecked = v.tabs.length > 0 && chosen.length === v.tabs.length;
  // Browser tab groups: a head before the first tab of each run of grouped tabs.
  const runs = groupRuns(v.tabs);
  const groupStart = (i: number) => {
    let k = i;
    while (!runs.has(k) && k > 0) k--;
    return k;
  };
  // Keys on a selection, as in Workona: D saves as resources, → moves, Delete closes, C copies.
  // They act while the focus is in the list (a row or its check box).
  const bar = useRef<HTMLDivElement>(null);
  const onKey = (e: KeyboardEvent) => {
    if (!chosen.length || !latestShown || e.metaKey || e.ctrlKey || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === "d") {
      void saveAsResources(s, pages(chosen));
      setPicked(new Set());
    } else if (key === "delete" || key === "backspace") {
      closeTabs(s, v.time, chosen);
      setPicked(new Set());
    } else if (key === "c") void copyLinks(pages(chosen));
    else if (key === "arrowright")
      bar.current?.querySelector<HTMLButtonElement>("button[aria-haspopup]")?.click();
    else if (key === "escape") setPicked(new Set());
    else return;
    e.preventDefault();
  };
  return (
    <>
      {preview.value !== null && (
        <button
          class="btn back"
          onClick={() => {
            preview.value = null;
          }}
        >
          ← {t("backToHistory", [stamp(preview.value)])}
        </button>
      )}
      {latestShown && v.tabs.length > 0 && (
        <div class="list-tools">
          <input
            type="checkbox"
            class="check"
            checked={allChecked}
            aria-label={t("selectAll")}
            title={t("selectAll")}
            onChange={() => setPicked(allChecked ? new Set() : new Set(v.tabs.map((_, i) => i)))}
          />
          {chosen.length > 0 ? (
            <div class="bulk" role="toolbar" aria-label={t("selection")} ref={bar}>
              <strong>{t("selectedCount", [String(chosen.length)])}</strong>
              <button
                class="btn"
                onClick={() => {
                  closeTabs(s, v.time, chosen);
                  setPicked(new Set());
                }}
              >
                <CloseIcon />
                <span>{t("closeSelected")}</span>
              </button>
              <MoveAction
                from={refs(chosen)}
                title=""
                windowId={windowId}
                spaceId={s.id}
                button="btn"
                done={() => setPicked(new Set())}
              />
              <button
                class="btn"
                onClick={() => {
                  void saveAsResources(s, pages(chosen));
                  setPicked(new Set());
                }}
              >
                <BookmarkIcon />
                <span>{t("saveAsResources")}</span>
              </button>
              <button class="btn" onClick={() => void copyLinks(pages(chosen))}>
                <CopyIcon />
                <span>{t("copyLinks")}</span>
              </button>
              <button class="btn" onClick={() => mailLinks(s.name, pages(chosen))}>
                <span>{t("sendEmail")}</span>
              </button>
              <button class="btn btn-ghost" onClick={() => setPicked(new Set())}>
                {t("clearSelection")}
              </button>
            </div>
          ) : (
            <span class="muted list-hint">{t("selectHint")}</span>
          )}
          <Menu label={t("tabActions")} buttonClass="btn-icon">
            <button role="menuitem" onClick={() => arrangeTabs(s, "alpha")}>
              <span class="menu-spacer" />
              <span>{t("sortAlpha")}</span>
            </button>
            <button role="menuitem" onClick={() => arrangeTabs(s, "domain")}>
              <span class="menu-spacer" />
              <span>{t("sortDomain")}</span>
            </button>
            <button role="menuitem" onClick={() => arrangeTabs(s, "dedupe")}>
              <span class="menu-spacer" />
              <span>{t("closeDuplicates")}</span>
            </button>
            {windowId !== null && (
              <button role="menuitem" onClick={() => suspendTabs(s)}>
                <span class="menu-spacer" />
                <span>{t("suspendAll")}</span>
              </button>
            )}
            {windowId !== null && (
              <>
                <MenuSep />
                <button role="menuitem" onClick={() => void askMerge(windowId)}>
                  <MergeIcon />
                  <span>{t("mergeHere")}</span>
                </button>
                <button
                  role="menuitem"
                  disabled={!canSplit(windowId)}
                  onClick={() => splitInTwo(windowId)}
                >
                  <SplitWindowIcon />
                  <span>{t("splitInTwo")}</span>
                </button>
              </>
            )}
            <MenuSep />
            <button role="menuitem" onClick={() => void saveAsResources(s, v.tabs)}>
              <BookmarkIcon />
              <span>{t("saveAllAsResources")}</span>
            </button>
            <button role="menuitem" onClick={() => void copyLinks(v.tabs)}>
              <CopyIcon />
              <span>{t("copyAllLinks")}</span>
            </button>
          </Menu>
        </div>
      )}
      {!v.tabs.length && <EmptyVersion s={s} />}
      <div class="tab-list" onKeyDown={onKey}>
        {v.tabs.map((tab, i) => {
          const live = view.tabs[i];
          const run = runs.get(i);
          const group = tab.group !== undefined ? v.groups?.[tab.group] : undefined;
          const foldKey = s.id + ":" + v.time + ":" + groupStart(i);
          const liveGid = run ? view.tabs[i]?.groupId : undefined;
          // Only the latest layout can move; older versions are history.
          const groupRefs =
            run && latestShown ? refs(Array.from({ length: run.count }, (_, k) => i + k)) : [];
          const groupName = run ? (v.groups?.[run.group]?.title ?? "") : "";
          const head = run && v.groups?.[run.group] && (
            <GroupHead
              group={v.groups[run.group]}
              count={run.count}
              folded={foldedGroups.value.has(foldKey)}
              onToggle={() => toggleGroup(foldKey)}
              actions={
                latestShown ? (
                  <GroupActions
                    refs={groupRefs}
                    name={groupName}
                    windowId={windowId}
                    spaceId={s.id}
                    gid={liveGid}
                  />
                ) : undefined
              }
              onDragStart={
                latestShown ? () => dragGroup(groupRefs, groupName, s.id, windowId) : undefined
              }
            />
          );
          if (group && foldedGroups.value.has(foldKey))
            return <Fragment key={i + ":" + tab.url}>{head}</Fragment>;
          return (
            <Fragment key={i + ":" + tab.url}>
              {head}
              <Row
                group={group}
                title={tab.title}
                subtitle={
                  hostOf(tab.url) +
                  (tab.pinned ? " · " + t("pinned") : "") +
                  (live?.discarded ? " · " + t("suspendedTab") : "")
                }
                url={tab.url}
                label={stateLabel(states[i], tab.title)}
                state={states[i]}
                selected={picked.has(i)}
                check={
                  latestShown
                    ? {
                        checked: picked.has(i),
                        toggle: (range) => toggle(i, range),
                        title: tab.title,
                      }
                    : undefined
                }
                onActivate={() => openVersion(s, v, i)}
                onDragStart={
                  latestShown
                    ? () => {
                        const idx = picked.has(i) ? chosen : [i];
                        draggedTabs.value = {
                          refs: refs(idx),
                          title: idx.length === 1 ? v.tabs[idx[0]].title : "",
                          from: s.id,
                          window: windowId,
                        };
                      }
                    : undefined
                }
                drop={
                  latestShown && live?.id !== undefined
                    ? {
                        accept: () => sameWindow(windowId),
                        onDrop: () => {
                          const d = draggedTabs.value;
                          if (d) reorderTabs(d.refs, live.id as number);
                          setPicked(new Set());
                        },
                      }
                    : undefined
                }
                extra={
                  live?.audible || live?.mutedInfo?.muted ? (
                    <button
                      class={"btn-icon audio" + (live.mutedInfo?.muted ? " is-muted" : "")}
                      title={t(live.mutedInfo?.muted ? "unmute" : "mute")}
                      aria-label={t(live.mutedInfo?.muted ? "unmute" : "mute")}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleMute(live);
                      }}
                    >
                      <SpeakerIcon />
                    </button>
                  ) : undefined
                }
                actions={
                  <>
                    <CopyAction url={tab.url} />
                    {latestShown && (
                      <MoveAction
                        from={
                          live?.id !== undefined
                            ? { tabId: live.id }
                            : { id: s.id, time: v.time, index: i }
                        }
                        title={tab.title}
                        windowId={windowId}
                        spaceId={s.id}
                      />
                    )}
                    {latestShown && live && <TabMenu tabs={[live]} />}
                    {latestShown && (
                      <button
                        class="btn-icon danger"
                        title={t(live ? "closeTab" : "removeFromWorkspace")}
                        aria-label={t(live ? "closeTab" : "removeFromWorkspace")}
                        onClick={() =>
                          live?.id !== undefined
                            ? closeLiveTab(live.id, tab.title)
                            : removeSavedTab(s, v, i)
                        }
                      >
                        <CloseIcon />
                      </button>
                    )}
                  </>
                }
              />
            </Fragment>
          );
        })}
      </div>
    </>
  );
}
function EmptyVersion({ s }: { s: Space }) {
  const previous: Snapshot | undefined = s.recovery?.tabs.length
    ? s.recovery
    : versions(s).find((x) => x.tabs.length);
  return (
    <div class="empty">
      <p>{t("noWebTabs")}</p>
      {previous && (
        <button
          class="btn"
          onClick={() => {
            mode.value = "history";
            preview.value = previous.time;
          }}
        >
          {t("viewVersionWith", [tabCount(previous.tabs.length)])}
        </button>
      )}
    </div>
  );
}
