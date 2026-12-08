// A PDF of a tab as it looks on screen, made through the debugger protocol of that one tab. The
// browser's print dialog lays the page out again for paper: print style sheets, A4 width, cut
// pages, backgrounds dropped. Here the page is printed with its screen styles at the width of the
// window, on one page as tall as the page (cut only past 200 inches, the PDF limit), with
// backgrounds. Text stays text and links stay links. Sizes that depend on the window's height
// (100vh heroes) would grow to the paper's height, so they are measured and held first.
import { autoScroll } from "./scroll.ts";

/** The tallest PDF page readers accept: 200 inches, in CSS pixels. */
const MAX_PAGE = 200 * 96;

// Each script runs in the page (Runtime.evaluate): self-contained, no outside names. Sizes are
// kept per element, so elements that come or go in between do not shift the others.
const SIZES = ["height", "min-height", "max-height", "font-size", "top", "bottom", "width"];
function measure(props: string[]): number {
  const map = new Map<Element, string[]>();
  for (const el of document.querySelectorAll("body *")) {
    const s = getComputedStyle(el);
    map.set(
      el,
      props.map((p) => s.getPropertyValue(p)),
    );
  }
  (window as unknown as { __tabfolioSizes?: unknown }).__tabfolioSizes = map;
  return map.size;
}
function hold(props: string[]): number {
  const w = window as unknown as {
    __tabfolioSizes?: Map<Element, string[]>;
    __tabfolioHeld?: unknown;
  };
  const before = w.__tabfolioSizes ?? new Map<Element, string[]>();
  const undo: [HTMLElement, string, string, string][] = [];
  for (const [el, b] of before) {
    if (!el.isConnected || !(el instanceof HTMLElement || el instanceof SVGElement)) continue;
    const s = getComputedStyle(el);
    props.forEach((p, k) => {
      if (s.getPropertyValue(p) === b[k]) return;
      const st = (el as HTMLElement).style;
      undo.push([el as HTMLElement, p, st.getPropertyValue(p), st.getPropertyPriority(p)]);
      st.setProperty(p, b[k], "important");
    });
  }
  delete w.__tabfolioSizes;
  w.__tabfolioHeld = undo;
  return undo.length;
}
function release(): number {
  const w = window as unknown as { __tabfolioHeld?: [HTMLElement, string, string, string][] };
  const undo = w.__tabfolioHeld ?? [];
  for (const [el, prop, value, prio] of undo.reverse()) {
    if (value) el.style.setProperty(prop, value, prio);
    else el.style.removeProperty(prop);
  }
  delete w.__tabfolioHeld;
  return undo.length;
}

/** Pages that scroll inside a box (chat apps, mail, docs) instead of the window: that box and
 *  the boxes around it grow to their content, so the whole of it is printed. Undone by release(). */
function unroll(): number {
  const w = window as unknown as { __tabfolioHeld?: [HTMLElement, string, string, string][] };
  const undo = (w.__tabfolioHeld ??= []);
  const root = document.scrollingElement ?? document.documentElement;
  if (root.scrollHeight > innerHeight + 40) return 0;
  let best: HTMLElement | null = null;
  let most = 0;
  for (const el of document.querySelectorAll<HTMLElement>("body *")) {
    const extra = el.scrollHeight - el.clientHeight;
    if (extra < 60 || el.clientHeight < innerHeight * 0.3 || extra <= most) continue;
    const oy = getComputedStyle(el).overflowY;
    if (oy !== "auto" && oy !== "scroll" && oy !== "overlay") continue;
    best = el;
    most = extra;
  }
  if (!best) return 0;
  const set = (el: HTMLElement, prop: string, value: string) => {
    const st = el.style;
    undo.push([el, prop, st.getPropertyValue(prop), st.getPropertyPriority(prop)]);
    st.setProperty(prop, value, "important");
  };
  for (let el: HTMLElement | null = best; el; el = el.parentElement) {
    const s = getComputedStyle(el);
    if (s.position === "fixed") set(el, "position", "absolute");
    if (s.position === "fixed" || s.position === "absolute") set(el, "bottom", "auto");
    set(el, "height", "auto");
    set(el, "max-height", "none");
    set(el, "overflow", "visible");
  }
  return most;
}
/** For pages cut to paper: fixed bars would be printed on every page; they stay at the top. */
function unfix(): number {
  const w = window as unknown as { __tabfolioHeld?: [HTMLElement, string, string, string][] };
  const undo = (w.__tabfolioHeld ??= []);
  let n = 0;
  for (const el of document.querySelectorAll<HTMLElement>("body *")) {
    const pos = getComputedStyle(el).position;
    if (pos !== "fixed" && pos !== "sticky") continue;
    undo.push([
      el,
      "position",
      el.style.getPropertyValue("position"),
      el.style.getPropertyPriority("position"),
    ]);
    el.style.setProperty("position", pos === "fixed" ? "absolute" : "relative", "important");
    n++;
  }
  return n;
}

type Send = <T = unknown>(method: string, params?: object) => Promise<T>;
interface Metrics {
  cssLayoutViewport: { clientWidth: number; clientHeight: number };
  cssContentSize: { width: number; height: number };
}

export type Paper = "long" | "a4" | "letter";
export const PAPERS: readonly Paper[] = ["long", "a4", "letter"];
export interface PdfOptions {
  /** Scroll through the page first so that lazy content is there. */
  lazy?: boolean;
  /** One page as tall as the page (default), or A4 / Letter pages with the screen's look. */
  paper?: Paper;
}
interface Laid {
  send: Send;
  evaluate: <T>(expression: string) => Promise<T>;
  /** The window's width and the page's full height, in CSS pixels. */
  width: number;
  height: number;
}

// The browser's own bars above a page, per window, at their smallest: the "being debugged" bar
// stays a few seconds after a save, and the next page would be laid out shorter.
const barsSeen = new Map<number, number>();
async function tabSize(api: typeof chrome, tab: chrome.tabs.Tab) {
  let height = tab.height;
  const win = await api.windows.get(tab.windowId).catch(() => null);
  if (win?.height && tab.height && win.state !== "fullscreen") {
    const bars = Math.min(win.height - tab.height, barsSeen.get(tab.windowId) ?? Infinity);
    barsSeen.set(tab.windowId, bars);
    height = win.height - bars;
  }
  return { width: tab.width, height };
}

/** Attach to the tab, lay the page out for a picture of all of it, run `fn`, put it all back. */
async function laidOut<T>(
  api: typeof chrome,
  tabId: number,
  o: PdfOptions & { paged?: boolean },
  fn: (p: Laid) => Promise<T>,
): Promise<T> {
  if (!api.debugger)
    throw Error("PDF and PNG need the debugger permission (Chromium browsers only)");
  const target = { tabId };
  // The tab's size before the browser's "being debugged" bar takes a strip of it: the page is
  // laid out at that size throughout, as it was on screen.
  const tab = await tabSize(api, await api.tabs.get(tabId));
  await api.debugger.attach(target, "1.3");
  const send: Send = (method, params) =>
    api.debugger.sendCommand(target, method, params) as Promise<never>;
  const evaluate = async <R>(expression: string): Promise<R> => {
    const r = await send<{ result: { value: R }; exceptionDetails?: { text: string } }>(
      "Runtime.evaluate",
      { expression, returnByValue: true, awaitPromise: true },
    );
    if (r.exceptionDetails) throw Error("page script: " + r.exceptionDetails.text);
    return r.result.value;
  };
  let held = false;
  try {
    const { cssLayoutViewport: vp } = await send<Metrics>("Page.getLayoutMetrics");
    const zoom = (await api.tabs.getZoom?.(tabId).catch(() => 1)) || 1;
    const screen = {
      width: Math.round(tab.width ? tab.width / zoom : vp.clientWidth),
      height: Math.round(tab.height ? tab.height / zoom : vp.clientHeight),
      deviceScaleFactor: 0,
      mobile: false,
    };
    await send("Emulation.setDeviceMetricsOverride", screen);
    // The width the page has, without a scroll bar that takes room.
    const inner = (await send<Metrics>("Page.getLayoutMetrics")).cssLayoutViewport;
    const width = Math.round(inner.clientWidth);
    const height = screen.height;
    if (o.lazy !== false) await evaluate(`(${autoScroll.toString()})()`);
    // What changes when only the window's height changes depends on it: hold those sizes.
    const props = JSON.stringify(SIZES);
    await evaluate(`(${measure.toString()})(${props})`);
    await send("Emulation.setDeviceMetricsOverride", {
      ...screen,
      height: height + 331,
      deviceScaleFactor: 0,
      mobile: false,
    });
    await evaluate("new Promise((r) => setTimeout(r, 80))");
    await evaluate(`(${hold.toString()})(${props})`);
    held = true;
    await send("Emulation.setDeviceMetricsOverride", screen);
    await evaluate(`(${unroll.toString()})()`);
    if (o.paged) await evaluate(`(${unfix.toString()})()`);
    await send("Emulation.setEmulatedMedia", { media: "screen" });
    await evaluate("new Promise((r) => requestAnimationFrame(() => setTimeout(r, 60)))");
    const { cssContentSize: size } = await send<Metrics>("Page.getLayoutMetrics");
    return await fn({ send, evaluate, width, height: Math.max(Math.ceil(size.height), height) });
  } finally {
    try {
      if (held) await evaluate(`(${release.toString()})()`);
      await send("Emulation.setEmulatedMedia", { media: "" });
      await send("Emulation.clearDeviceMetricsOverride");
    } catch {
      /* the tab went away */
    }
    await api.debugger.detach(target).catch(() => undefined);
  }
}

const PAPER_INCHES: Record<Exclude<Paper, "long">, [number, number]> = {
  a4: [210 / 25.4, 297 / 25.4],
  letter: [8.5, 11],
};
export async function pagePdf(
  api: typeof chrome,
  tabId: number,
  o: PdfOptions = {},
): Promise<string> {
  const paper = o.paper ?? "long";
  return laidOut(api, tabId, { ...o, paged: paper !== "long" }, async ({ send, width, height }) => {
    const common = {
      printBackground: true,
      preferCSSPageSize: false,
      generateTaggedPDF: true,
      generateDocumentOutline: true,
    };
    if (paper === "long") {
      const r = await send<{ data: string }>("Page.printToPDF", {
        ...common,
        paperWidth: width / 96,
        paperHeight: Math.min(height, MAX_PAGE) / 96,
        marginTop: 0,
        marginBottom: 0,
        marginLeft: 0,
        marginRight: 0,
        scale: 1,
      });
      return r.data;
    }
    // Paper pages: the window's width fitted between margins, pages cut by the browser.
    const [pw, ph] = PAPER_INCHES[paper];
    const margin = 0.4;
    const scale = Math.min(2, Math.max(0.1, ((pw - 2 * margin) * 96) / width));
    const r = await send<{ data: string }>("Page.printToPDF", {
      ...common,
      paperWidth: pw,
      paperHeight: ph,
      marginTop: margin,
      marginBottom: margin,
      marginLeft: margin,
      marginRight: margin,
      scale,
    });
    return r.data;
  });
}

/** The tallest picture worth making, in device pixels (canvas limits are near 32 767). */
const MAX_PNG = 30000;
/** A picture of the whole page as on screen (PNG, base64), sharp on high-density screens. */
export async function pagePng(
  api: typeof chrome,
  tabId: number,
  o: PdfOptions = {},
): Promise<string> {
  return laidOut(api, tabId, o, async ({ send, evaluate, width, height }) => {
    const dpr = Math.max(1, Math.min(3, (await evaluate<number>("devicePixelRatio")) || 1));
    const scale = Math.min(dpr, MAX_PNG / height);
    const W = Math.round(width * scale);
    const H = Math.round(height * scale);
    // Pieces small enough for the GPU, put together on a canvas.
    const step = Math.max(256, Math.floor(8000 / scale));
    const pieces: { y: number; data: string }[] = [];
    for (let y = 0; y < height; y += step) {
      const r = await send<{ data: string }>("Page.captureScreenshot", {
        format: "png",
        captureBeyondViewport: true,
        fromSurface: true,
        clip: { x: 0, y, width, height: Math.min(step, height - y), scale },
      });
      pieces.push({ y, data: r.data });
    }
    if (pieces.length === 1 || typeof OffscreenCanvas === "undefined") return pieces[0].data;
    const canvas = new OffscreenCanvas(W, H);
    const ctx = canvas.getContext("2d")!;
    for (const p of pieces) {
      const bytes = Uint8Array.from(atob(p.data), (c) => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
      ctx.drawImage(bmp, 0, Math.round(p.y * scale));
      bmp.close();
    }
    const blob = await canvas.convertToBlob({ type: "image/png" });
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = "";
    for (let i = 0; i < buf.length; i += 0x8000)
      s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(s);
  });
}
