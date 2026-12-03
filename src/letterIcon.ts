// A workspace's letter icon: the first letter of its name on a circle in its colour, as an SVG
// data URL. Pure, so the unit tests run it directly.
import type { Color } from "./model.ts";

/** The same colours as the sidebar dots (style.css, --c-*). */
export const HEX: Record<Color, string> = {
  blue: "#3b82f6",
  orange: "#f59e0b",
  red: "#ef4444",
  purple: "#8b5cf6",
  magenta: "#ec4899",
  green: "#22c55e",
  teal: "#14b8a6",
  gray: "#9ca3af",
};
/** For a workspace without a colour. */
const PLAIN = "#475569";

/** The first character as the reader sees it: "Đồ án" gives "Đ", an emoji stays whole. */
export function initial(name: string): string {
  const text = name.trim();
  if (!text) return "?";
  const first =
    typeof Intl.Segmenter === "function"
      ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
          .segment(text)
          [Symbol.iterator]()
          .next().value?.segment
      : Array.from(text)[0];
  return (first ?? "?").toLocaleUpperCase();
}
// Relative luminance (WCAG) of a #rrggbb colour.
function luminance(hex: string): number {
  const c = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
/** White when it reaches 3:1 on the fill (a large glyph), otherwise near-black. */
export function ink(fill: string): string {
  return 1.05 / (luminance(fill) + 0.05) >= 3 ? "#ffffff" : "#111827";
}
const escape = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

/** An SVG data URL: the letter on a coloured circle. */
export function letterIcon(name: string, color?: Color): string {
  const fill = color ? HEX[color] : PLAIN;
  const letter = initial(name);
  const size = [...letter].length > 1 || /\p{Extended_Pictographic}/u.test(letter) ? 17 : 19;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">` +
    `<circle cx="16" cy="16" r="16" fill="${fill}"/>` +
    `<text x="16" y="16.5" text-anchor="middle" dominant-baseline="central" ` +
    `font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif" ` +
    `font-size="${size}" font-weight="650" fill="${ink(fill)}">${escape(letter)}</text></svg>`;
  return "data:image/svg+xml," + encodeURIComponent(svg);
}
