// Favicons come from the browser's own favicon cache through the extension's _favicon route
// (Chromium, `favicon` permission). No request leaves the browser; a page never visited has
// no icon, and hosts without the route (Safari) fall back to a monogram.
const api: typeof chrome = (globalThis as { browser?: typeof chrome }).browser ?? chrome;
let supported: boolean | null = null;
export function faviconURL(pageUrl: string, size = 32): string | null {
  if (supported === false) return null;
  try {
    const base = api.runtime.getURL("/_favicon/");
    if (supported === null) supported = /^chrome-extension:/.test(base);
    if (!supported) return null;
    return base + "?pageUrl=" + encodeURIComponent(pageUrl) + "&size=" + size;
  } catch {
    supported = false;
    return null;
  }
}
export const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};
export const monogram = (host: string): string =>
  host
    .replace(/^www\./, "")
    .slice(0, 1)
    .toUpperCase() || "•";
