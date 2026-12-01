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
