import type { JSX } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { t } from "../../model.ts";
import { hostOf } from "../../favicon.ts";
import { windowLabel } from "../live.ts";
import {
  closeLiveTab,
  closeWindow,
  copyLink,
  focusTab,
  focusWindow,
  latest,
  linkWindow,
  openVersion,
  ownWindow,
  removeSavedTab,
  spaces,
  suggestions,
  tabCount,
  viewOf,
  windows,
} from "../store.ts";
import { cancelClose, closeNow, previewFocus, previewTarget, scheduleClose } from "../hover.ts";
import { Favicon } from "./Favicon.tsx";
import { CloseIcon, CopyIcon, ExternalIcon, PowerIcon } from "./Icons.tsx";
import type { TabState } from "../live.ts";

interface Line {
  key: string;
  title: string;
  url: string;
  state: TabState;
  live: chrome.tabs.Tab | null;
  go: () => void;
  remove: (() => void) | null;
}
// The panel that opens beside a sidebar item: its tabs, their state and quick actions.
export function Preview() {
  const target = previewTarget.value;
  const panel = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  useLayoutEffect(() => {
    if (!target || !panel.current) return;
    const h = panel.current.offsetHeight;
    const max = Math.max(8, innerHeight - h - 8);
    setTop(Math.min(Math.max(8, target.rect.top), max));
    if (previewFocus.value) panel.current.querySelector<HTMLElement>(".prow")?.focus();
  }, [target]);
  if (!target) return null;
  let name: string, meta: string, lines: Line[], footer: JSX.Element | null;
  if (target.kind === "space") {
    const s = spaces.value.find((x) => x.id === target.id);
    if (!s) return null;
    const v = latest(s);
    const view = viewOf(s, v);
    const open = view.windowId !== null;
    const count = (k: TabState) => view.states.filter((x) => x === k).length;
    name = s.name;
    meta =
      tabCount(v.tabs.length) +
      " · " +
      (open
        ? t("liveCounts", [String(count("open")), String(count("pending"))])
        : t("closedSaved"));
    lines = v.tabs.map((tab, i) => ({
      key: i + ":" + tab.url,
      title: tab.title,
      url: tab.url,
      state: view.states[i],
      live: view.tabs[i],
      go: () => openVersion(s, v, i),
      remove:
        view.tabs[i]?.id !== undefined
          ? () => closeLiveTab(view.tabs[i]!.id as number, tab.title)
          : () => removeSavedTab(s, v, i),
    }));
    const match = open ? undefined : suggestions.value.find((x) => x.spaceId === s.id);
    const matchWindow = match && windows.value.find((w) => w.windowId === match.windowId);
    footer = (
      <div class="preview-footer">
        {match && matchWindow && (
          <button class="btn btn-primary" onClick={() => linkWindow(s, match.windowId)}>
            {t("linkToWindow", [
              windowLabel(matchWindow, (n) => t("plusMore", [n]), t("emptyWindow")),
            ])}
          </button>
        )}
        <button class={"btn" + (match ? "" : " btn-primary")} onClick={() => openVersion(s, v)}>
          {open ? t("goToWindow") : t("openWorkspace")}
        </button>
        {open && view.windowId !== ownWindow.value && (
          <button class="btn" onClick={() => closeWindow(s)} title={t("closeWindowHint")}>
            <PowerIcon />
            <span>{t("closeWindow")}</span>
          </button>
        )}
      </div>
    );
  } else {
    const w = windows.value.find((x) => x.windowId === target.windowId);
    if (!w) return null;
    name = windowLabel(w, (n) => t("plusMore", [n]), t("emptyWindow"));
    meta = t("windowMeta", [tabCount(w.entries.length)]);
    lines = w.items.map(({ tab, entry }) => ({
      key: String(tab.id),
      title: entry.title,
      url: entry.url,
      state: "open" as TabState,
      live: tab,
      go: () => focusTab(tab),
      remove: tab.id !== undefined ? () => closeLiveTab(tab.id as number, entry.title) : null,
    }));
    const match = suggestions.value.find((x) => x.windowId === w.windowId);
    const matchSpace = match && spaces.value.find((s) => s.id === match.spaceId);
    footer = (
      <div class="preview-footer">
        {matchSpace && (
          <button class="btn btn-primary" onClick={() => linkWindow(matchSpace, w.windowId)}>
            {t("linkToWindow", [matchSpace.name])}
          </button>
        )}
        <button
          class={"btn" + (matchSpace ? "" : " btn-primary")}
          onClick={() => focusWindow(w.windowId)}
        >
          {t("goToWindow")}
        </button>
      </div>
    );
  }
  return (
    <div
      ref={panel}
      class="preview"
      role="dialog"
      aria-label={name}
      style={{ left: target.rect.right + 10, top }}
      onMouseEnter={cancelClose}
      onMouseLeave={scheduleClose}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          closeNow(true);
        }
      }}
    >
      <div class="preview-head">
        <strong>{name}</strong>
        <span>{meta}</span>
      </div>
      <div class="preview-list">
        {lines.map((l) => (
          <div
            key={l.key}
            class="prow"
            role="button"
            tabIndex={0}
            title={l.title}
            onClick={(e) => {
              if ((e.target as HTMLElement).closest(".prow-actions")) return;
              l.go();
            }}
            onKeyDown={(e) => {
              if (
                (e.key === "Enter" || e.key === " ") &&
                !(e.target as HTMLElement).closest(".prow-actions")
              ) {
                e.preventDefault();
                l.go();
              }
            }}
          >
            <span
              class={"state-dot " + l.state}
              title={t(
                l.state === "open"
                  ? "stateOpen"
                  : l.state === "pending"
                    ? "statePending"
                    : "stateSaved",
              )}
            />
            <Favicon url={l.url} />
            <span class="prow-text">
              <span class="prow-title">{l.title}</span>
              <span class="prow-host">{hostOf(l.url)}</span>
            </span>
            <span class="prow-actions">
              <button
                class="btn-icon"
                title={t(l.live ? "actionGoTo" : "actionOpen", [l.title])}
                aria-label={t(l.live ? "actionGoTo" : "actionOpen", [l.title])}
                onClick={l.go}
              >
                <ExternalIcon />
              </button>
              <button
                class="btn-icon"
                title={t("copyLink")}
                aria-label={t("copyLink")}
                onClick={() => void copyLink(l.url)}
              >
                <CopyIcon />
              </button>
              {l.remove && (
                <button
                  class="btn-icon danger"
                  title={t(l.live ? "closeTab" : "removeFromWorkspace")}
                  aria-label={t(l.live ? "closeTab" : "removeFromWorkspace")}
                  onClick={l.remove}
                >
                  <CloseIcon />
                </button>
              )}
            </span>
          </div>
        ))}
        {!lines.length && <p class="hint">{t("noWebTabs")}</p>}
      </div>
      {footer}
    </div>
  );
}
