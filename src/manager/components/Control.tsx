// Menus that control live tabs and tab groups from the manager page (src/manager/control.ts).
import type { SaveFormat } from "../../capture/save.ts";
import { t, GROUP_COLORS, type GroupColor } from "../../model.ts";
import {
  closeGroup,
  closeLiveTabs,
  duplicateTab,
  editGroup,
  foldGroupInBrowser,
  groupTabs,
  groupToNewWindow,
  reloadTabs,
  setGroupColor,
  setMuted,
  savePages,
  setPinned,
  suspendTabs,
  ungroup,
  ungroupTabs,
} from "../control.ts";
import { liveGroups, liveTabs, tabCount } from "../store.ts";
import {
  CloseIcon,
  DuplicateIcon,
  EditIcon,
  GroupIcon,
  MoonIcon,
  OpenWindowIcon,
  PinIcon,
  ReloadIcon,
  DownloadIcon,
  SpeakerIcon,
} from "./Icons.tsx";
import { Menu, MenuLabel, MenuSep } from "./Menu.tsx";

/** "More" for one live tab, or for several selected ones (`tabs`). */
export function TabMenu({
  tabs,
  label,
  button = "btn-icon",
  icon,
}: {
  tabs: chrome.tabs.Tab[];
  label?: string;
  button?: string;
  icon?: preact.ComponentChildren;
}) {
  const ids = tabs.map((x) => x.id!).filter((x) => x !== undefined);
  if (!ids.length) return null;
  const one = tabs.length === 1 ? tabs[0] : null;
  const windowId = tabs[0].windowId;
  const groups = liveGroups.value.filter((g) => g.windowId === windowId);
  const allPinned = tabs.every((x) => x.pinned);
  const allMuted = tabs.every((x) => x.mutedInfo?.muted);
  const grouped = tabs.filter((x) => (x.groupId ?? -1) >= 0);
  return (
    <Menu label={label ?? t("tabMore")} buttonClass={button} icon={icon}>
      <button role="menuitem" onClick={() => reloadTabs(ids)}>
        <ReloadIcon />
        <span>{t("reload")}</span>
      </button>
      {one && (
        <button role="menuitem" onClick={() => duplicateTab(one.id!)}>
          <DuplicateIcon />
          <span>{t("duplicateTab")}</span>
        </button>
      )}
      <button role="menuitem" onClick={() => setPinned(ids, !allPinned)}>
        <PinIcon />
        <span>{t(allPinned ? "unpin" : "pin")}</span>
      </button>
      <button role="menuitem" onClick={() => setMuted(ids, !allMuted)}>
        <SpeakerIcon />
        <span>{t(allMuted ? "unmute" : "mute")}</span>
      </button>
      <button
        role="menuitem"
        disabled={tabs.every((x) => x.active || x.discarded)}
        onClick={() => suspendTabs(ids)}
      >
        <MoonIcon />
        <span>{t("suspendTab")}</span>
      </button>
      <SaveItems tabs={tabs} />
      <MenuSep />
      <MenuLabel>{t("tabGroup")}</MenuLabel>
      <button role="menuitem" disabled={allPinned} onClick={() => groupTabs(ids)}>
        <GroupIcon />
        <span>{t("newGroup")}…</span>
      </button>
      {groups
        .filter((g) => !one || one.groupId !== g.id)
        .map((g) => (
          <button
            key={g.id}
            role="menuitem"
            disabled={allPinned}
            onClick={() => groupTabs(ids, g.id)}
          >
            <span class={"group-dot g-" + g.color} aria-hidden="true" />
            <span class="menu-text">{t("addToGroup", [g.title || t("unnamedGroup")])}</span>
          </button>
        ))}
      {grouped.length > 0 && (
        <button role="menuitem" onClick={() => ungroupTabs(grouped.map((x) => x.id!))}>
          <span class="menu-spacer" />
          <span>{t("removeFromGroup")}</span>
        </button>
      )}
      <MenuSep />
      <button role="menuitem" class="danger" onClick={() => closeLiveTabs(ids)}>
        <CloseIcon />
        <span>{one ? t("closeTab") : t("closeTabsTitle", [tabCount(ids.length)])}</span>
      </button>
    </Menu>
  );
}

/** Save pages as files: one HTML file, a PDF as on screen, a picture, the text as Markdown. */
function SaveItems({ tabs, label }: { tabs: chrome.tabs.Tab[]; label?: string }) {
  const web = tabs.filter((x) => /^https?:/i.test(x.url ?? ""));
  if (!web.length) return null;
  const item = (formats: SaveFormat[], text: string) => (
    <button role="menuitem" onClick={() => savePages(web, formats)}>
      <DownloadIcon />
      <span>{text}</span>
    </button>
  );
  return (
    <>
      <MenuSep />
      <MenuLabel>{label ?? t("savePageLabel")}</MenuLabel>
      {item(["html"], t("saveHtml"))}
      {item(["pdf"], t("savePdf"))}
      {item(["png"], t("savePng"))}
      {item(["md"], t("saveMd"))}
      {item(["html", "pdf"], t("saveBoth"))}
    </>
  );
}

/** "More" for a live tab group: name and colour, folded in the browser, ungroup, move, close. */
export function GroupMenu({ gid }: { gid: number }) {
  const g = liveGroups.value.find((x) => x.id === gid);
  if (!g) return null;
  return (
    <Menu label={t("groupActions", [g.title || t("unnamedGroup")])} buttonClass="btn-icon">
      <button role="menuitem" onClick={() => editGroup(gid)}>
        <EditIcon />
        <span>{t("editGroup")}…</span>
      </button>
      <div class="menu-swatches" role="group" aria-label={t("groupColor")}>
        {GROUP_COLORS.map((c: GroupColor) => (
          <button
            key={c}
            role="menuitem"
            class={"swatch g-" + c + (g.color === c ? " is-current" : "")}
            title={t("color_" + c)}
            aria-label={t("color_" + c)}
            onClick={() => setGroupColor(gid, c)}
          />
        ))}
      </div>
      <button role="menuitem" onClick={() => foldGroupInBrowser(gid, !g.collapsed)}>
        <span class="menu-spacer" />
        <span>{t(g.collapsed ? "expandInBrowser" : "collapseInBrowser")}</span>
      </button>
      <button role="menuitem" onClick={() => groupToNewWindow(gid)}>
        <OpenWindowIcon />
        <span>{t("groupToNewWindow")}</span>
      </button>
      <button role="menuitem" onClick={() => ungroup(gid)}>
        <span class="menu-spacer" />
        <span>{t("ungroup")}</span>
      </button>
      <SaveItems
        tabs={liveTabs.value.filter((x) => x.groupId === gid)}
        label={t("saveGroupPages")}
      />
      <MenuSep />
      <button role="menuitem" class="danger" onClick={() => closeGroup(gid)}>
        <CloseIcon />
        <span>{t("closeGroup")}</span>
      </button>
    </Menu>
  );
}
