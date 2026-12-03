import { COLORS, t, type Space } from "../../model.ts";
import {
  canOpenHere,
  closeWindow,
  duplicateSpace,
  focusWindow,
  isMac,
  liveTabs,
  home,
  moveSpace,
  openHere,
  openInNewWindow,
  ownWindow,
  setColor,
  sections,
  spaces,
} from "../store.ts";
import { windowOf } from "../live.ts";
import {
  DuplicateIcon,
  EditIcon,
  OpenWindowIcon,
  PowerIcon,
  SwapIcon,
  TrashIcon,
  ArchiveIcon,
  InfoIcon,
  SectionIcon,
  BookmarkIcon,
  MergeIcon,
} from "./Icons.tsx";
import { MenuLabel, MenuSep } from "./Menu.tsx";
import {
  addProperty,
  editDescription,
  moveToSection,
  saveTemplate,
  setArchived,
  mergeHere,
} from "../content.ts";

export interface SpaceHandles {
  rename: (s: Space) => void;
  remove: (s: Space) => void;
}
export const clickHint = () => (isMac ? "⌘ " : "Ctrl + ") + t("click");
// The workspace menu, shared by the detail header and the sidebar: window commands first, then
// editing, ordering and deletion.
export function SpaceMenuItems({ s, handles }: { s: Space; handles: SpaceHandles | null }) {
  const windowId = windowOf(liveTabs.value, home, s.id);
  const here = windowId !== null && windowId === ownWindow.value;
  const index = spaces.value.findIndex((x) => x.id === s.id);
  return (
    <>
      {windowId === null ? (
        <>
          <button role="menuitem" onClick={() => openInNewWindow(s)}>
            <OpenWindowIcon />
            <span>{t("openNewWindow")}</span>
            <kbd>{clickHint()}</kbd>
          </button>
          <button
            role="menuitem"
            disabled={!canOpenHere.value}
            title={t(canOpenHere.value ? "openHereHint" : "openHereBlocked")}
            onClick={() => openHere(s)}
          >
            <SwapIcon />
            <span>{t("openHere")}</span>
          </button>
        </>
      ) : (
        !here && (
          <>
            <button role="menuitem" onClick={() => focusWindow(windowId)}>
              <OpenWindowIcon />
              <span>{t("goToWindow")}</span>
            </button>
            <button role="menuitem" onClick={() => closeWindow(s)} title={t("closeWindowHint")}>
              <PowerIcon />
              <span>{t("closeWindow")}</span>
            </button>
            {ownWindow.value !== null && (
              <button role="menuitem" onClick={() => void mergeHere(windowId)}>
                <MergeIcon />
                <span>{t("mergeIntoThis")}</span>
              </button>
            )}
          </>
        )
      )}
      {!here && <MenuSep />}
      <button role="menuitem" onClick={() => duplicateSpace(s)}>
        <DuplicateIcon />
        <span>{t("duplicate")}</span>
      </button>
      <button role="menuitem" onClick={() => void editDescription(s)}>
        <InfoIcon />
        <span>{t(s.description ? "editDescription" : "addDescription")}</span>
      </button>
      <button role="menuitem" onClick={() => void addProperty(s)}>
        <span class="menu-glyph">{"{}"}</span>
        <span>{t("addProperty")}</span>
      </button>
      <button role="menuitem" onClick={() => void saveTemplate(s)}>
        <BookmarkIcon />
        <span>{t("saveTemplate")}</span>
      </button>
      <MenuSep />
      <button role="menuitem" onClick={() => handles?.rename(s)}>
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
      <MenuLabel>{t("moveToSection")}</MenuLabel>
      <div class="menu-scroll short">
        {sections.value.map((sec) => (
          <button
            key={sec.id}
            role="menuitem"
            aria-checked={s.section === sec.id}
            onClick={() => void moveToSection(s, sec.id)}
          >
            <SectionIcon />
            <span class="menu-text">{sec.name}</span>
            {s.section === sec.id && <span class="menu-hint">✓</span>}
          </button>
        ))}
        {s.section && (
          <button role="menuitem" onClick={() => void moveToSection(s, null)}>
            <span class="menu-spacer" />
            <span>{t("noSection")}</span>
          </button>
        )}
        <button role="menuitem" onClick={() => void moveToSection(s, "new")}>
          <span class="menu-spacer" />
          <span>{t("newSectionDots")}</span>
        </button>
      </div>
      <MenuSep />
      <button role="menuitem" onClick={() => void setArchived(s, !s.archived)}>
        <ArchiveIcon />
        <span>{t(s.archived ? "unarchive" : "archiveSpace")}</span>
      </button>
      <button role="menuitem" class="danger" onClick={() => handles?.remove(s)}>
        <TrashIcon />
        <span>{t("deleteWorkspace")}</span>
      </button>
    </>
  );
}
