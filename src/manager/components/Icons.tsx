// Inline icons: 16px, stroke follows the text colour.
import type { JSX } from "preact";

type Props = JSX.SVGAttributes<SVGSVGElement> & { size?: number };
const svg = (paths: string, extra: Partial<Props> = {}) =>
  function Icon({ size = 16, ...rest }: Props) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
        focusable="false"
        {...extra}
        {...rest}
        dangerouslySetInnerHTML={{ __html: paths }}
      />
    );
  };
export const SearchIcon = svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>');
export const PlusIcon = svg('<path d="M12 5v14M5 12h14"/>');
export const CopyIcon = svg(
  '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
);
export const CloseIcon = svg('<path d="M6 6l12 12M18 6 6 18"/>');
export const ExternalIcon = svg('<path d="M7 17 17 7M9 7h8v8"/>');
export const HistoryIcon = svg(
  '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M12 8v4l3 2"/>',
);
export const WindowIcon = svg(
  '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/>',
);
export const FolderIcon = svg(
  '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
);
export const PinIcon = svg('<path d="M12 17v5"/><path d="M8 3h8l-1 7 3 3H6l3-3z"/>');
export const DownloadIcon = svg(
  '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 20h16"/>',
);
export const UploadIcon = svg('<path d="M12 15V3"/><path d="m7 8 5-5 5 5"/><path d="M4 20h16"/>');
export const ChevronIcon = svg('<path d="m9 6 6 6-6 6"/>');
export const DotIcon = svg('<circle cx="12" cy="12" r="5"/>', {
  fill: "currentColor",
  stroke: "none",
});
export const ArrowIcon = svg('<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>');
export const CheckIcon = svg('<path d="m5 12 5 5L20 7"/>');
export const SettingsIcon = svg(
  '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
);
export const MoreIcon = svg(
  '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
  { fill: "currentColor", stroke: "none" },
);
export const TrashIcon = svg(
  '<path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/>',
);
export const EditIcon = svg('<path d="M4 20h4l10-10-4-4L4 16z"/><path d="m12.5 7.5 4 4"/>');
export const PowerIcon = svg('<path d="M12 3v9"/><path d="M6.3 7a8 8 0 1 0 11.4 0"/>');
export const LayersIcon = svg('<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>');
export const OpenWindowIcon = svg(
  '<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
);
export const SwapIcon = svg(
  '<path d="M4 8h14"/><path d="m15 5 3 3-3 3"/><path d="M20 16H6"/><path d="m9 13-3 3 3 3"/>',
);
export const DuplicateIcon = svg(
  '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
);
export const MoveIcon = svg(
  '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 12h8"/><path d="m13 9 3 3-3 3"/>',
);
export const SaveIcon = svg(
  '<path d="M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z"/><path d="M8 4v5h7V4"/><path d="M8 20v-6h8v6"/>',
);
export const SpeakerIcon = svg(
  '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/><path d="M19 6a8.5 8.5 0 0 1 0 12"/>',
);
export const SplitIcon = svg(
  '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
);
export const BookmarkIcon = svg('<path d="M6 4h12v17l-6-4-6 4z"/>');
export const NoteIcon = svg(
  '<path d="M5 4h10l4 4v12H5z"/><path d="M14 4v5h5"/><path d="M8 13h8M8 17h5"/>',
);
export const StarIcon = svg(
  '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
);
export const LinkIcon = svg(
  '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
);
export const ArchiveIcon = svg(
  '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9"/><path d="M10 13h4"/>',
);
export const TasksIcon = svg(
  '<path d="m4 7 2 2 4-4"/><path d="M13 7h7"/><path d="m4 16 2 2 4-4"/><path d="M13 16h7"/>',
);
export const InfoIcon = svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>');
export const SectionIcon = svg('<path d="M4 6h16M4 12h16M4 18h10"/>');
export const MergeIcon = svg(
  '<path d="M5 4l7 7 7-7"/><path d="M12 11v9"/><path d="m9 17 3 3 3-3"/>',
);
export const SplitWindowIcon = svg(
  '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/><path d="m15 10 2 2-2 2"/>',
);
export const ReloadIcon = svg('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>');
export const MoonIcon = svg('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>');
export const GroupIcon = svg(
  '<rect x="3" y="6" width="18" height="13" rx="3"/><path d="M7 6V4h10v2"/>',
);
export const MinimizeIcon = svg('<path d="M5 18h14"/>');
