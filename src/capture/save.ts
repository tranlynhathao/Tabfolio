// Saving tabs as files (run by the service worker): one HTML file with everything inside
// (page.ts), a PDF that looks like the screen and a picture of the whole page (pdf.ts), and the
// readable text as Markdown (markdown.ts). Files go to the Downloads folder, under
// Tabfolio/<workspace>/<group>/, named by date and page title.
import type { PageText } from "./markdown.ts";
import type { FrameResult, SerializeOptions } from "./page.ts";
import { pagePdf, pagePng, type Paper } from "./pdf.ts";

export type SaveFormat = "html" | "pdf" | "png" | "md";
export const SAVE_FORMATS: readonly SaveFormat[] = ["html", "pdf", "png", "md"];
/** Formats from a list or a word: "html", "pdf,md", "both" (html and pdf), "all". */
export function parseFormats(value: unknown): SaveFormat[] {
  const words = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[\s,+]+/)
      : [];
  const out = new Set<SaveFormat>();
  for (const w of words) {
    const k = String(w).trim().toLowerCase();
    if (k === "both") ["html", "pdf"].forEach((f) => out.add(f as SaveFormat));
    else if (k === "all") SAVE_FORMATS.forEach((f) => out.add(f));
    else if (k === "markdown") out.add("md");
    else if ((SAVE_FORMATS as readonly string[]).includes(k)) out.add(k as SaveFormat);
    else if (k) throw Error("format: html, pdf, png, md, both or all");
  }
  if (!out.size) throw Error("format: html, pdf, png, md, both or all");
  return SAVE_FORMATS.filter((f) => out.has(f));
}
/** Formats that read the page's content (they need access to the site). */
export const readsPage = (formats: SaveFormat[]) => formats.some((f) => f === "html" || f === "md");
export interface SaveOptions {
  formats: SaveFormat[];
  /** PDF: one page as tall as the page, or A4 / Letter pages. */
  paper?: Paper;
  /** Only what is selected (HTML and Markdown), in this frame of the tab. */
  selection?: boolean;
  frameId?: number;
  /** Scroll through the page first so that lazy content is there (on by default). */
  lazy?: boolean;
  /** Bring the tab to the front while it is saved, then go back (pages in the background may
   *  not load what appears on scrolling). */
  activate?: boolean;
  keepScripts?: boolean;
}
export interface SavedPage {
  tabId: number;
  title: string;
  url: string;
  /** Where the files are, as the browser reports them, and their download ids. */
  files: string[];
  downloads: number[];
  /** Resources put inside the HTML file, and those that could not be had. */
  resources?: number;
  failed?: number;
  missing?: string[];
}

type Api = typeof chrome;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Tabs being saved right now: only their pages may ask the worker for resources. */
const capturing = new Set<number>();

export const ALL_SITES = { origins: ["<all_urls>"] };
export async function hasPageAccess(api: Api): Promise<boolean> {
  return !!(await api.permissions?.contains(ALL_SITES).catch(() => false));
}
export const isSavable = (url?: string) => /^https?:/i.test(url ?? "");

// The capture script asks for what its page may not read itself (other sites without CORS).
export function listenForCapture(api: Api) {
  api.runtime.onMessage.addListener(
    (m: { op?: string; url?: unknown; text?: unknown; max?: unknown }, sender, reply) => {
      if (m?.op !== "captureFetch") return false;
      const tabId = sender.tab?.id;
      if (
        sender.id !== api.runtime.id ||
        tabId === undefined ||
        !capturing.has(tabId) ||
        typeof m.url !== "string"
      ) {
        reply(null);
        return false;
      }
      const page = sender.url || sender.tab?.url || "";
      void fetchResource(m.url, m.text === true, Number(m.max) || 40 * 1024 * 1024, page).then(
        reply,
        () => reply(null),
      );
      return true;
    },
  );
}
// The page being saved names what is fetched, so it is held to what that page could show: no
// addresses on this computer or the local network unless the page itself is there, and none of
// the user's cookies.
// Otherwise a page could pull private content into a file the user may later share.
async function fetchResource(url: string, text: boolean, max: number, page: string) {
  let target: URL, from: URL;
  try {
    target = new URL(url);
    from = new URL(page);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(target.protocol)) return null;
  const local = isLocalHost(from.hostname);
  if (isLocalHost(target.hostname) && !local) return null;
  const res = await fetch(target.href, {
    // The page's own origin is read by the page itself; the worker only asks other origins, and
    // asks them as an anonymous visitor.
    credentials: "omit",
    cache: "force-cache",
    referrerPolicy: "no-referrer",
  });
  // A redirect may land somewhere the first address was not allowed to go.
  const landed = new URL(res.url || target.href);
  if (isLocalHost(landed.hostname) && !local) return null;
  if (!res.ok) return null;
  const type = res.headers.get("content-type") ?? "";
  if (Number(res.headers.get("content-length")) > max) return null;
  if (text) return { data: await res.text(), type };
  const buf = await res.arrayBuffer();
  if (buf.byteLength > max) return null;
  return { data: `data:${mime(type, url)};base64,${base64(new Uint8Array(buf))}`, type };
}
/** This computer or a private network, by name or address (extensions cannot resolve names).
 *  An IPv6 address counts as public only in the global range 2000::/3, and not when it carries
 *  an IPv4 address of a private range (::ffff:, NAT64 64:ff9b::). */
export function isLocalHost(host: string): boolean {
  const h = host
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (h === "localhost" || /\.(localhost|local|internal|lan|intranet|home\.arpa)$/.test(h))
    return true;
  if (h.includes(":")) {
    const v4 = embeddedV4(h);
    if (v4) return localV4(v4);
    return !/^[23][0-9a-f]{0,3}:/.test(h) || /^2001:0?db8:/.test(h);
  }
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (v4) return localV4(v4.slice(1).map(Number));
  if (/^[\d.]+$/.test(h) || /^0x/i.test(h)) return true; // an address in an odd spelling
  return !h.includes("."); // a bare name ("router", "nas")
}
/** The IPv4 address inside an IPv6 one (::ffff:a.b.c.d, ::ffff:7f00:1, 64:ff9b::7f00:1). */
function embeddedV4(h: string): number[] | null {
  const m = /^(?:::ffff:(?:0:)?|64:ff9b::|::)(.+)$/.exec(h);
  if (!m) return null;
  const dotted = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(m[1]);
  if (dotted) return dotted.slice(1).map(Number);
  const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(m[1]);
  if (!hex) return null;
  const [x, y] = [parseInt(hex[1], 16), parseInt(hex[2], 16)];
  return [x >> 8, x & 255, y >> 8, y & 255];
}
function localV4([a, b]: number[]): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19))
  );
}
function mime(header: string, url: string): string {
  const t = header.split(";")[0].trim().toLowerCase();
  if (t && t !== "application/octet-stream" && t !== "text/plain") return t;
  const ext = /\.([a-z0-9]+)(?:[?#]|$)/i.exec(url)?.[1]?.toLowerCase() ?? "";
  return (
    {
      svg: "image/svg+xml",
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      gif: "image/gif",
      webp: "image/webp",
      avif: "image/avif",
      ico: "image/x-icon",
      woff: "font/woff",
      woff2: "font/woff2",
      ttf: "font/ttf",
      otf: "font/otf",
      css: "text/css",
    }[ext] ??
    (t || "application/octet-stream")
  );
}
function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const utf8Base64 = (text: string) => base64(new TextEncoder().encode(text));

// ------------------------------------------------------------------------------------ HTML
type Injected = {
  __tabfolioCapture?: {
    scroll(): Promise<void>;
    tag(): number;
    serialize(o: SerializeOptions): Promise<FrameResult>;
  };
};

export async function pageHtml(
  api: Api,
  tabId: number,
  o: SaveOptions,
): Promise<{ html: string; resources: number; failed: number; missing: string[] }> {
  if (!api.scripting) throw Error("this browser cannot read pages for saving");
  capturing.add(tabId);
  try {
    const all = o.selection ? { tabId, frameIds: [o.frameId ?? 0] } : { tabId, allFrames: true };
    await api.scripting.executeScript({ target: all, files: ["capture.js"] });
    if (o.lazy !== false)
      await api.scripting.executeScript({
        target: { tabId },
        func: () => (globalThis as Injected).__tabfolioCapture?.scroll(),
      });
    await api.scripting.executeScript({
      target: all,
      func: () => (globalThis as Injected).__tabfolioCapture?.tag() ?? 0,
    });
    await sleep(250); // the frames' tokens travel by postMessage
    const results = await Promise.race([
      api.scripting.executeScript({
        target: all,
        func: (opts: SerializeOptions) =>
          (globalThis as Injected).__tabfolioCapture?.serialize(opts) ?? null,
        args: [{ keepScripts: o.keepScripts === true, selection: o.selection === true }],
      }),
      sleep(180000).then(() => {
        throw Error("the page took too long to save");
      }),
    ]);
    const frames = results
      .map((r) => r.result as FrameResult | null)
      .filter((r): r is FrameResult => !!r);
    const topId = o.selection ? (o.frameId ?? 0) : 0;
    const top = results.find((r) => r.frameId === topId)?.result as FrameResult | null | undefined;
    if (!top) throw Error("the page could not be read");
    return {
      html: assemble(top.html, frames),
      resources: frames.reduce((n, f) => n + f.resources, 0),
      failed: frames.reduce((n, f) => n + f.failed, 0),
      missing: frames.flatMap((f) => f.missing).slice(0, 20),
    };
  } finally {
    capturing.delete(tabId);
  }
}
/** The page's readable text (or what is selected) as Markdown. */
export async function pageText(api: Api, tabId: number, o: SaveOptions): Promise<PageText> {
  if (!api.scripting) throw Error("this browser cannot read pages for saving");
  const target = { tabId, frameIds: [o.selection ? (o.frameId ?? 0) : 0] };
  await api.scripting.executeScript({ target, files: ["capture.js"] });
  const [r] = await api.scripting.executeScript({
    target,
    func: (selection: boolean) =>
      (
        globalThis as { __tabfolioCapture?: { markdown(o: object): PageText } }
      ).__tabfolioCapture?.markdown({ selection }) ?? null,
    args: [o.selection === true],
  });
  const text = r?.result as PageText | null | undefined;
  if (!text) throw Error("the page could not be read");
  return text;
}
const escAttr = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Put each frame's page into its <iframe> as srcdoc, frames inside frames too. */
export function assemble(top: string, frames: FrameResult[]): string {
  const byToken = new Map(frames.filter((f) => f.token).map((f) => [f.token!, f]));
  const used = new Set<string>();
  const fill = (html: string, depth: number): string =>
    html
      .replace(
        /<iframe\b([^>]*?) data-tabfolio-frame="([^"]+)"([^>]*)>/g,
        (_m, a: string, token: string, b: string) => {
          const child = byToken.get(token);
          if (!child || depth > 12 || used.has(token)) return `<iframe${a}${b}>`;
          used.add(token);
          const rest = (a + b).replace(/ srcdoc="[^"]*"/g, "");
          return `<iframe${rest} srcdoc="${escAttr(fill(child.html, depth + 1))}">`;
        },
      )
      .replace(/<frame\b([^>]*?) data-tabfolio-frame="[^"]+"/g, "<frame$1");
  return fill(top, 0);
}

// ------------------------------------------------------------------------------- one tab
async function settle(api: Api, tabId: number, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const tab = await api.tabs.get(tabId);
    if (tab.status === "complete" && !tab.discarded) return;
    await sleep(200);
  }
}
function clean(s: string, max = 90): string {
  return (
    s
      // eslint-disable-next-line no-control-regex -- control characters are not allowed in names
      .replace(/[\u0000-\u001f\u007f<>:"/\\|?*~]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^[.\s]+|[.\s]+$/g, "")
      .slice(0, max)
      .trim() || "page"
  );
}
function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())}`;
}
/** Downloads-relative path without extension: Tabfolio/<folders>/<date> <title>. */
export function fileBase(title: string, folders: string[], d = new Date(), suffix = ""): string {
  return [
    "Tabfolio",
    ...folders.filter(Boolean).map((f) => clean(f, 60)),
    `${stamp(d)} ${clean(title)}${suffix ? " " + clean(suffix, 30) : ""}`,
  ].join("/");
}
/** Backgrounds in every frame when printing (frames of other sites do not get the PDF's flag). */
const PRINT_COLORS =
  "@media print{*,*::before,*::after{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}}";

export async function savePage(
  api: Api,
  tabId: number,
  o: SaveOptions,
  folders: string[],
  suffix = "",
): Promise<SavedPage> {
  const formats = parseFormats(o.formats);
  let tab = await api.tabs.get(tabId);
  if (!isSavable(tab.url)) throw Error("only web pages (http, https) can be saved");
  const before = o.activate
    ? (await api.tabs.query({ active: true, windowId: tab.windowId }))[0]
    : undefined;
  try {
    if (tab.discarded) await api.tabs.reload(tabId);
    if (o.activate && !tab.active) await api.tabs.update(tabId, { active: true });
    await settle(api, tabId);
    tab = await api.tabs.get(tabId);
    const base = fileBase(tab.title || tab.url || "page", folders, new Date(), suffix);
    const out: SavedPage = {
      tabId,
      title: tab.title ?? "",
      url: tab.url ?? "",
      files: [],
      downloads: [],
    };
    const put = async (data: string, type: string, ext: string, b64 = false) => {
      const d = await download(api, data, type, `${base}.${ext}`, b64);
      out.files.push(d.path);
      out.downloads.push(d.id);
    };
    let scrolled = false;
    const lazy = () => o.lazy !== false && !o.selection && !scrolled;
    for (const f of formats) {
      if (f === "html") {
        const h = await pageHtml(api, tabId, { ...o, lazy: lazy() });
        scrolled ||= lazy();
        out.resources = h.resources;
        out.failed = h.failed;
        if (h.missing.length) out.missing = h.missing;
        await put(h.html, "text/html", "html");
      } else if (f === "md") {
        const m = await pageText(api, tabId, o);
        await put(m.markdown, "text/markdown", "md");
      } else {
        const opts = { lazy: lazy(), paper: o.paper };
        scrolled ||= opts.lazy;
        if (f === "pdf") {
          const css = { target: { tabId, allFrames: true }, css: PRINT_COLORS };
          const styled = await api.scripting
            ?.insertCSS(css)
            .then(() => true)
            .catch(() => false);
          try {
            await put(await pagePdf(api, tabId, opts), "application/pdf", "pdf", true);
          } finally {
            if (styled) await api.scripting.removeCSS(css).catch(() => undefined);
          }
        } else await put(await pagePng(api, tabId, opts), "image/png", "png", true);
      }
    }
    return out;
  } finally {
    if (before?.id !== undefined && before.id !== tabId)
      await api.tabs.update(before.id, { active: true }).catch(() => undefined);
  }
}

// ------------------------------------------------------------------------------ downloads
const OFFSCREEN = "offscreen.html";
async function offscreen(api: Api): Promise<boolean> {
  if (!api.offscreen) return false;
  const url = api.runtime.getURL(OFFSCREEN);
  const open = await api.runtime
    .getContexts?.({
      contextTypes: ["OFFSCREEN_DOCUMENT" as chrome.runtime.ContextType],
      documentUrls: [url],
    })
    .catch(() => []);
  if (!open?.length)
    await api.offscreen
      .createDocument({
        url: OFFSCREEN,
        reasons: ["BLOBS" as chrome.offscreen.Reason],
        justification: "Turn a saved page into a file to download",
      })
      .catch((e: Error) => {
        if (!/single offscreen|only a single/i.test(e.message)) throw e;
      });
  return true;
}
/** Download text (or base64 bytes) as a file; returns the full path it got and its id. */
export async function download(
  api: Api,
  data: string,
  type: string,
  filename: string,
  isBase64 = false,
): Promise<{ path: string; id: number }> {
  if (!api.downloads) throw Error("this browser cannot download files for Tabfolio");
  let url: string;
  let blob = false;
  if (await offscreen(api)) {
    const r = (await api.runtime.sendMessage({
      target: "tabfolio-offscreen",
      op: "blob",
      data,
      type,
      base64: isBase64,
    })) as { url?: string } | undefined;
    if (!r?.url) throw Error("could not prepare the file");
    url = r.url;
    blob = true;
  } else url = `data:${type};base64,` + (isBase64 ? data : utf8Base64(data));
  try {
    const id = await api.downloads.download({
      url,
      filename,
      conflictAction: "uniquify",
      saveAs: false,
    });
    return { path: await finished(api, id), id };
  } finally {
    if (blob)
      void api.runtime
        .sendMessage({ target: "tabfolio-offscreen", op: "revoke", url })
        .catch(() => undefined);
  }
}
function finished(api: Api, id: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => done(Error("the download did not finish")), 120000);
    const done = (e: Error | null) => {
      clearTimeout(timer);
      api.downloads.onChanged.removeListener(on);
      if (e) return reject(e);
      void api.downloads.search({ id }).then((r) => resolve(r[0]?.filename ?? ""), reject);
    };
    const on = (d: chrome.downloads.DownloadDelta) => {
      if (d.id !== id) return;
      if (d.state?.current === "complete") done(null);
      else if (d.state?.current === "interrupted")
        done(Error("download failed: " + (d.error?.current ?? "")));
    };
    api.downloads.onChanged.addListener(on);
    // It may have finished before the listener was there.
    void api.downloads.search({ id }).then((r) => {
      if (r[0]?.state === "complete") done(null);
      else if (r[0]?.state === "interrupted") done(Error("download failed: " + (r[0].error ?? "")));
    });
  });
}
