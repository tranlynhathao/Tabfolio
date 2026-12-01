import type { ComponentChildren } from "preact";
import { COLORS, t, versions, type Color, type Snapshot, type Space } from "../../model.ts";
import {
  closeLiveTab,
  closeWindow,
  copyLink,
  current,
  focusTab,
  focusWindow,
  latest,
  linkAll,
  linkWindow,
  mode,
  moveSpace,
  openVersion,
  ownWindow,
  paused,
  preview,
  query,
  removeSavedTab,
  results,
  selectedWindow,
  setColor,
  spaces,
  status,
  storageError,
  suggestions,
  tabCount,
  version,
  viewOf,
  windows,
} from "../store.ts";
import { hostOf } from "../../favicon.ts";
import { windowLabel } from "../live.ts";
import { Row, stateLabel } from "./TabRow.tsx";
import {
  CloseIcon,
  CopyIcon,
  EditIcon,
  HistoryIcon,
  LayersIcon,
  PowerIcon,
  TrashIcon,
} from "./Icons.tsx";
import { Menu } from "./Menu.tsx";

const stamp = (time: number) =>
  new Date(time).toLocaleString(undefined, { dateStyle: "short", timeStyle: "medium" });
export interface DetailHandles {
  rename: (s: Space) => void;
  remove: (s: Space) => void;
}

interface FrameProps {
  name: string;
  meta: string;
  color?: Color;
  commands?: ComponentChildren;
  switcher?: boolean;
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
  switcher = false,
  pausedNotice = false,
  links = "all",
  children,
}: FrameProps) {
  return (
    <main class="detail">
      <header class="detail-header">
        <div class="detail-title">
          <h1 id="name">
            {color && <span class="color-dot title-dot" data-color={color} aria-hidden="true" />}
            {name}
          </h1>
          <p id="meta">{meta}</p>
        </div>
        <div class="commands">{commands}</div>
      </header>
      {links !== undefined && <LinkBanner only={links === "all" ? undefined : links} />}
      <div id="switcher" class="segmented" hidden={!switcher} role="group">
        <button
          id="tabsBtn"
          aria-pressed={mode.value === "tabs"}
          onClick={() => {
            mode.value = "tabs";
            preview.value = null;
          }}
        >
          {t("tabsView")}
        </button>
        <button
          id="historyBtn"
          aria-pressed={mode.value === "history"}
          onClick={() => {
            mode.value = "history";
            preview.value = null;
          }}
        >
          {t("historyView")}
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
  const win = selectedWindow.value;
  if (win !== null) return <WindowView windowId={win} />;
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

function SearchView() {
  const q = query.value.trim();
  const hits = results.value;
  const meta = !hits.length
    ? t("noResults", [q])
    : hits.length === 1
      ? t("resultOne", [q])
      : t("resultMany", [String(hits.length), q]);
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
            subtitle={r.host + " · " + r.space.name}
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
    </Frame>
  );
}

function WindowView({ windowId }: { windowId: number }) {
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
  return (
    <Frame
      name={label}
      meta={t("windowMeta", [tabCount(w.entries.length)])}
      links={windowId}
      commands={
        here ? null : (
          <button class="btn btn-primary" onClick={() => focusWindow(windowId)}>
            {t("goToWindow")}
          </button>
        )
      }
    >
      <p class="hint">{here ? t("saveHereHint") : t("saveFromThere")}</p>
      {rows.map(({ tab, entry }, i) => (
        <Row
          key={tab.id ?? i}
          title={entry.title}
          subtitle={hostOf(entry.url) + (tab.pinned ? " · " + t("pinned") : "")}
          url={entry.url}
          label={t("actionGoTo", [entry.title])}
          state="open"
          onActivate={() => focusTab(tab)}
          actions={
            <>
              <CopyAction url={entry.url} />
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
      ))}
    </Frame>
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
        (count("saved") ? " · " + t("notInWindow", [String(count("saved"))]) : ""));
  const listing = mode.value === "history" && preview.value === null;
  const missing = count("saved"),
    waiting = count("pending");
  const here = windowId !== null && windowId === ownWindow.value;
  const latestShown = preview.value === null;
  const restoreHidden = listing || !v.tabs.length || (here && !missing);
  const restoreText =
    windowId === null
      ? t(latestShown ? "openWorkspace" : "openSession")
      : missing
        ? t("addTabs", [tabCount(missing)])
        : t("goToWindow");
  const loadAllHidden = listing || !v.tabs.length || !(missing || waiting);
  const index = spaces.value.findIndex((x) => x.id === s.id);
  // A closed workspace whose pages are already open in a window: linking comes first, so the
  // primary action never opens the same pages twice.
  const match = windowId === null ? suggestions.value.find((x) => x.spaceId === s.id) : undefined;
  const matchWindow = match && windows.value.find((w) => w.windowId === match.windowId);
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
        class={"btn" + (match ? "" : " btn-primary")}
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
      <Menu label={t("moreActions")}>
        <button role="menuitem" onClick={() => handles()?.rename(s)}>
          <EditIcon />
          <span>{t("rename")}</span>
        </button>
        <div class="menu-colors" role="group" aria-label={t("color")}>
          <button
            role="menuitem"
            class={"swatch none" + (!s.color ? " is-current" : "")}
            title={t("colorNone")}
            aria-label={t("colorNone")}
            onClick={() => setColor(s, null)}
          />
          {COLORS.map((c) => (
            <button
              key={c}
              role="menuitem"
              class={"swatch" + (s.color === c ? " is-current" : "")}
              data-color={c}
              title={t("color" + c[0].toUpperCase() + c.slice(1))}
              aria-label={t("color" + c[0].toUpperCase() + c.slice(1))}
              onClick={() => setColor(s, c)}
            />
          ))}
        </div>
        {windowId !== null && !here && (
          <button role="menuitem" onClick={() => closeWindow(s)} title={t("closeWindowHint")}>
            <PowerIcon />
            <span>{t("closeWindow")}</span>
          </button>
        )}
        <button role="menuitem" disabled={index <= 0} onClick={() => moveSpace(s, -1)}>
          <span class="menu-spacer" />
          <span>{t("moveUp")}</span>
        </button>
        <button
          role="menuitem"
          disabled={index < 0 || index >= spaces.value.length - 1}
          onClick={() => moveSpace(s, 1)}
        >
          <span class="menu-spacer" />
          <span>{t("moveDown")}</span>
        </button>
        <button role="menuitem" class="danger" onClick={() => handles()?.remove(s)}>
          <TrashIcon />
          <span>{t("deleteWorkspace")}</span>
        </button>
      </Menu>
    </>
  );
  return (
    <Frame
      name={s.name}
      meta={meta}
      color={s.color}
      commands={commands}
      switcher
      pausedNotice={paused.value[s.id] !== undefined}
    >
      {listing ? (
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
          {!v.tabs.length && <EmptyVersion s={s} />}
          {v.tabs.map((tab, i) => {
            const live = view.tabs[i];
            return (
              <Row
                key={i + ":" + tab.url}
                title={tab.title}
                subtitle={hostOf(tab.url) + (tab.pinned ? " · " + t("pinned") : "")}
                url={tab.url}
                label={stateLabel(states[i], tab.title)}
                state={states[i]}
                onActivate={() => openVersion(s, v, i)}
                actions={
                  <>
                    <CopyAction url={tab.url} />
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
            );
          })}
        </>
      )}
    </Frame>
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
