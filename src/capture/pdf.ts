// A PDF of a tab as it looks on screen, made through the debugger protocol of that one tab. The
// browser's print dialog lays the page out again for paper: print style sheets, A4 width, cut
// pages, backgrounds dropped. Here the page is printed with its screen styles at the width of the
// window, on one page as tall as the page, with backgrounds. Text stays text and links stay links. Sizes that depend on the window's height
// (100vh heroes) would grow to the paper's height, so they are measured and held first.
import { autoScroll } from "./scroll.ts";

/** The tallest single page made, in CSS pixels: 3000 inches. Chrome, Brave, Preview and pdf.js
 *  open such pages; Acrobat shows only the first 200 inches of a page. */
const MAX_PAGE = 3000 * 96;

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
    __tabfolioHeld?: unknown[];
  };
  const before = w.__tabfolioSizes ?? new Map<Element, string[]>();
  const undo: [HTMLElement, string, string, string][] = [];
  for (const [el, b] of before) {
    if (!el.isConnected || !(el instanceof HTMLElement || el instanceof SVGElement)) continue;
    const s = getComputedStyle(el);
    const typed = el.computedStyleMap?.();
    props.forEach((p, k) => {
      if (s.getPropertyValue(p) === b[k]) return;
      // A size left to the browser (top: auto, height: auto, max-height: none) is reported in
      // pixels too, but it follows the others: held, it would move the element (bottom: auto of
      // a positioned element reads as "-11744px" on a long page).
      const v = typed?.get(p);
      if (typeof CSSKeywordValue !== "undefined" && v instanceof CSSKeywordValue) return;
      const st = (el as HTMLElement).style;
      undo.push([el as HTMLElement, p, st.getPropertyValue(p), st.getPropertyPriority(p)]);
      st.setProperty(p, b[k], "important");
    });
  }
  delete w.__tabfolioSizes;
  // After what is already held there (the <iframe>s of this document grown before).
  w.__tabfolioHeld = [...(w.__tabfolioHeld ?? []), ...undo];
  return undo.length;
}
function release(): number {
  const w = window as unknown as {
    __tabfolioHeld?: [HTMLElement, string, string, string][];
    __tabfolioMedia?: [MediaList | Element, string][];
  };
  const undo = w.__tabfolioHeld ?? [];
  for (const [el, prop, value, prio] of undo.reverse()) {
    if (value) el.style.setProperty(prop, value, prio);
    else el.style.removeProperty(prop);
  }
  for (const [m, text] of (w.__tabfolioMedia ?? []).reverse()) {
    if (m instanceof Element) m.setAttribute("media", text);
    else m.mediaText = text;
  }
  const sheet = (w as { __tabfolioSheet?: CSSStyleSheet }).__tabfolioSheet;
  if (sheet) document.adoptedStyleSheets = document.adoptedStyleSheets.filter((x) => x !== sheet);
  delete w.__tabfolioHeld;
  delete w.__tabfolioMedia;
  delete (w as { __tabfolioSheet?: CSSStyleSheet }).__tabfolioSheet;
  return undo.length;
}

/** How much of a document is out of sight: below its own end, or in the box that scrolls. */
function hidden(): number {
  const root = document.scrollingElement ?? document.documentElement;
  let most = root.scrollHeight - innerHeight;
  for (const el of document.querySelectorAll<HTMLElement>("body *")) {
    const extra = el.scrollHeight - el.clientHeight;
    if (extra <= most || el.clientHeight < innerHeight * 0.3) continue;
    const oy = getComputedStyle(el).overflowY;
    if (oy === "auto" || oy === "scroll" || oy === "overlay") most = extra;
  }
  return most;
}
/** The full height of a document, not rounded down. */
function docHeight(): number {
  const root = document.scrollingElement ?? document.documentElement;
  return Math.ceil(
    Math.max(root.scrollHeight, document.documentElement.getBoundingClientRect().height),
  );
}
/** Run on an <iframe> (Runtime.callFunctionOn): make it `h` pixels tall and let the boxes around
 *  it grow with it, as unroll() does for a box that scrolls. Undone by release(). */
function growFrame(this: HTMLElement, h: number): number {
  const w = window as unknown as { __tabfolioHeld?: [HTMLElement, string, string, string][] };
  const undo = (w.__tabfolioHeld ??= []);
  const set = (el: HTMLElement, prop: string, value: string) => {
    const st = el.style;
    undo.push([el, prop, st.getPropertyValue(prop), st.getPropertyPriority(prop)]);
    st.setProperty(prop, value, "important");
  };
  set(this, "height", h + "px");
  set(this, "min-height", h + "px");
  set(this, "max-height", "none");
  for (let el = this.parentElement; el; el = el.parentElement) {
    const s = getComputedStyle(el);
    if (s.position === "fixed") set(el, "position", "absolute");
    if (s.position === "fixed" || s.position === "absolute") set(el, "bottom", "auto");
    if (s.height !== "auto") set(el, "height", "auto");
    if (s.maxHeight !== "none") set(el, "max-height", "none");
    if (s.overflowY !== "visible") set(el, "overflow", "visible");
  }
  return h;
}
/** Backgrounds printed: the PDF's flag does not reach frames of other sites, whose boxes came
 *  out white. A style sheet of its own, taken out by release(). */
function exactColors(): number {
  const w = window as unknown as { __tabfolioSheet?: CSSStyleSheet };
  if (w.__tabfolioSheet) return 0;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(
    "*,*::before,*::after{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}",
  );
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  w.__tabfolioSheet = sheet;
  return 1;
}
/** The colour behind a document (its root's, or its body's when the root has none). */
function canvasColor(): string {
  const seen = (c: string) => c && c !== "transparent" && !/^rgba\(.*,\s*0\)$/.test(c);
  const root = getComputedStyle(document.documentElement).backgroundColor;
  if (seen(root)) return root;
  const body = document.body ? getComputedStyle(document.body).backgroundColor : "";
  return seen(body) ? body : "";
}
/** Run on an <iframe>: paint the colour behind its document on the element itself. Printing
 *  leaves the background of a frame's document out, and the page behind showed through. */
function paintFrame(this: HTMLElement, color: string): number {
  const w = window as unknown as { __tabfolioHeld?: [HTMLElement, string, string, string][] };
  const st = this.style;
  (w.__tabfolioHeld ??= []).push([
    this,
    "background-color",
    st.getPropertyValue("background-color"),
    st.getPropertyPriority("background-color"),
  ]);
  st.setProperty("background-color", color, "important");
  return 1;
}

/** Printing always uses the light look of a page (Chrome ignores the dark-mode preference while
 *  printing, even when emulated). Keeps the look on screen: style rules for the scheme in use
 *  always apply, those for the other never, and the root asks for that scheme. Undone by
 *  release(). Style sheets of another site cannot be read and keep their rules. */
function keepScheme(dark: boolean): number {
  const w = window as unknown as {
    __tabfolioHeld?: [HTMLElement, string, string, string][];
    __tabfolioMedia?: [MediaList | Element, string][];
  };
  const undo = (w.__tabfolioMedia ??= []);
  const re = /\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/gi;
  const swap = (text: string) =>
    text.replace(re, (_, v: string) =>
      (v.toLowerCase() === "dark") === dark ? "(min-width: 0px)" : "(max-width: -1px)",
    );
  let n = 0;
  const fix = (m: MediaList | undefined | null) => {
    if (!m || !/prefers-color-scheme/i.test(m.mediaText)) return;
    undo.push([m, m.mediaText]);
    m.mediaText = swap(m.mediaText);
    n++;
  };
  const walk = (rules: CSSRuleList | undefined) => {
    for (const r of rules ?? []) {
      if (r instanceof CSSImportRule) {
        fix(r.media);
        if (r.styleSheet) sheet(r.styleSheet);
      } else if (r instanceof CSSMediaRule) {
        fix(r.media);
        walk(r.cssRules);
      } else if ("cssRules" in r) walk((r as CSSGroupingRule).cssRules);
    }
  };
  const sheet = (sh: CSSStyleSheet) => {
    fix(sh.media);
    try {
      walk(sh.cssRules);
    } catch {
      /* another site's style sheet */
    }
  };
  const roots: (Document | ShadowRoot)[] = [document];
  for (const el of document.querySelectorAll("*")) if (el.shadowRoot) roots.push(el.shadowRoot);
  for (const root of roots) {
    for (const sh of root.styleSheets) sheet(sh);
    for (const sh of root.adoptedStyleSheets ?? []) sheet(sh);
  }
  for (const src of document.querySelectorAll("picture source[media]")) {
    const text = src.getAttribute("media") ?? "";
    if (!/prefers-color-scheme/i.test(text)) continue;
    undo.push([src, text]);
    src.setAttribute("media", swap(text));
  }
  const held = (w.__tabfolioHeld ??= []);
  const st = document.documentElement.style;
  held.push([
    document.documentElement,
    "color-scheme",
    st.getPropertyValue("color-scheme"),
    st.getPropertyPriority("color-scheme"),
  ]);
  st.setProperty("color-scheme", dark ? "dark" : "light", "important");
  return n;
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

/** A document of the tab: the page itself, or a frame in it. `session` is the debugger session
 *  of a frame running in its own process (another site), `context` the script world made for a
 *  frame of the same process. */
interface Doc {
  session?: string;
  context?: number;
  frameId?: string;
  /** Where the frame's <iframe> element is: the session and script world of its parent. */
  owner?: { session?: string; context?: number };
  depth: number;
}
interface FrameTree {
  frame: { id: string };
  childFrames?: FrameTree[];
}

/** Attach to the tab, lay the page out for a picture of all of it, run `fn`, put it all back.
 *  Frames that hold most of the page and scroll inside (claude.ai artifacts, embedded apps,
 *  documentation viewers) grow to their content, so all of it is in the picture. */
async function laidOut<T>(
  api: typeof chrome,
  tabId: number,
  o: PdfOptions & { paged?: boolean; print?: boolean },
  fn: (p: Laid) => Promise<T>,
): Promise<T> {
  if (!api.debugger)
    throw Error("PDF and PNG need the debugger permission (Chromium browsers only)");
  const target = { tabId };
  // The tab's size before the browser's "being debugged" bar takes a strip of it: the page is
  // laid out at that size throughout, as it was on screen.
  const tab = await tabSize(api, await api.tabs.get(tabId));
  await api.debugger.attach(target, "1.3");
  const sendTo = <R>(session: string | undefined, method: string, params?: object) =>
    api.debugger.sendCommand(
      (session ? { tabId, sessionId: session } : target) as chrome.debugger.Debuggee,
      method,
      params,
    ) as Promise<R>;
  const send: Send = (method, params) => sendTo(undefined, method, params);
  const evaluateIn = async <R>(doc: Doc, expression: string): Promise<R> => {
    const r = await sendTo<{ result: { value: R }; exceptionDetails?: { text: string } }>(
      doc.session,
      "Runtime.evaluate",
      { expression, returnByValue: true, awaitPromise: true, contextId: doc.context },
    );
    if (r.exceptionDetails) throw Error("page script: " + r.exceptionDetails.text);
    return r.result.value;
  };
  const top: Doc = { depth: 0 };
  const evaluate = <R>(expression: string) => evaluateIn<R>(top, expression);
  const call = (fn: { toString(): string }, ...args: unknown[]) =>
    `(${fn.toString()})(${args.map((a) => JSON.stringify(a)).join(",")})`;
  const pause = (doc: Doc, ms: number) =>
    evaluateIn(doc, `new Promise((r) => requestAnimationFrame(() => setTimeout(r, ${ms})))`);
  let frames: Doc[] = [];
  const sessions = new Set<string>();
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
    // Read before any media is emulated here.
    const dark =
      o.print && (await evaluate<boolean>("matchMedia('(prefers-color-scheme: dark)').matches"));
    frames = await findFrames(api, tabId, sendTo, sessions);
    if (o.lazy !== false) await evaluate(call(autoScroll));
    // What changes when only the window's height changes depends on it: hold those sizes.
    await evaluate(call(measure, SIZES));
    await send("Emulation.setDeviceMetricsOverride", { ...screen, height: height + 331 });
    await pause(top, 60);
    await evaluate(call(hold, SIZES));
    await send("Emulation.setDeviceMetricsOverride", screen);
    await evaluate(call(unroll));
    // The frames that scroll inside, the innermost first: each grows to its content.
    for (const doc of [...frames].sort((a, b) => b.depth - a.depth))
      await unrollFrame(doc).catch(() => undefined);
    const docs = [top, ...frames];
    if (o.paged) for (const doc of docs) await evaluateIn(doc, call(unfix)).catch(() => 0);
    for (const s of [undefined, ...sessions])
      await sendTo(s, "Emulation.setEmulatedMedia", { media: "screen" }).catch(() => undefined);
    if (dark) for (const doc of docs) await evaluateIn(doc, call(keepScheme, true)).catch(() => 0);
    if (o.print) for (const doc of docs) await evaluateIn(doc, call(exactColors)).catch(() => 0);
    if (o.print)
      for (const doc of frames) {
        if (!doc.owner) continue;
        const color = await evaluateIn<string>(doc, call(canvasColor)).catch(() => "");
        if (color) await onOwner(doc, paintFrame, color).catch(() => undefined);
      }
    await pause(top, 60);
    // The content size comes rounded down: a page 15864.3 px tall needs 15865.
    const { cssContentSize: size } = await send<Metrics>("Page.getLayoutMetrics");
    const full = Math.max(Math.ceil(size.height), (await evaluate<number>(call(docHeight))) || 0);
    return await fn({ send, evaluate, width, height: Math.max(full, height) });
  } finally {
    for (const doc of [...frames, top]) await evaluateIn(doc, call(release)).catch(() => undefined);
    for (const s of [undefined, ...sessions]) {
      await sendTo(s, "Emulation.setEmulatedMedia", { media: "" }).catch(() => undefined);
      await sendTo(s, "Emulation.clearDeviceMetricsOverride").catch(() => undefined);
    }
    await api.debugger.detach(target).catch(() => undefined);
  }

  /** Run `fn` on the <iframe> element of a frame, in its parent's document. */
  async function onOwner(doc: Doc, fn: { toString(): string }, arg: unknown) {
    const owner = doc.owner!;
    const { backendNodeId } = await sendTo<{ backendNodeId: number }>(
      owner.session,
      "DOM.getFrameOwner",
      { frameId: doc.frameId },
    );
    const { object } = await sendTo<{ object: { objectId: string } }>(
      owner.session,
      "DOM.resolveNode",
      { backendNodeId, executionContextId: owner.context },
    );
    return sendTo(owner.session, "Runtime.callFunctionOn", {
      objectId: object.objectId,
      functionDeclaration: fn.toString(),
      arguments: [{ value: arg }],
      returnByValue: true,
    });
  }

  /** A frame that holds a large part of the page and has more than it shows: its sizes that
   *  follow its height are held, it grows to its content, and so do the boxes around it. */
  async function unrollFrame(doc: Doc) {
    if (!doc.frameId || !doc.owner) return;
    const view = await evaluateIn<{ w: number; h: number }>(
      doc,
      "({ w: innerWidth, h: innerHeight })",
    );
    if (view.w < 300 || view.h < 150) return;
    if (o.lazy !== false && (await evaluateIn<number>(doc, call(hidden))) > 40)
      await evaluateIn(doc, call(autoScroll, 8000));
    if ((await evaluateIn<number>(doc, call(hidden))) <= 40) return;
    const grow = (h: number) => onOwner(doc, growFrame, h);
    await evaluateIn(doc, call(measure, SIZES));
    await grow(view.h + 331);
    await pause(doc, 60);
    await evaluateIn(doc, call(hold, SIZES));
    await evaluateIn(doc, call(unroll));
    let h = view.h + 331;
    for (let i = 0; i < 3; i++) {
      const next = await evaluateIn<number>(doc, call(docHeight));
      if (Math.abs(next - h) <= 1) break;
      h = next;
      await grow(h);
      await pause(doc, 40);
    }
  }
}

/** Every frame of the tab: those of other sites through their own debugger sessions (attached
 *  automatically, also inside each other), those of the same process through a script world. */
async function findFrames(
  api: typeof chrome,
  tabId: number,
  sendTo: <R>(session: string | undefined, method: string, params?: object) => Promise<R>,
  sessions: Set<string>,
): Promise<Doc[]> {
  const attached: { session: string; frameId: string }[] = [];
  const onEvent = (src: chrome.debugger.Debuggee, method: string, params?: object) => {
    const p = params as { sessionId?: string; targetInfo?: { type: string; targetId: string } };
    if (src.tabId !== tabId || method !== "Target.attachedToTarget" || !p?.sessionId) return;
    if (p.targetInfo?.type !== "iframe") return;
    attached.push({ session: p.sessionId, frameId: p.targetInfo.targetId });
    sessions.add(p.sessionId);
  };
  api.debugger.onEvent.addListener(onEvent);
  const auto = { autoAttach: true, waitForDebuggerOnStart: false, flatten: true };
  try {
    await sendTo(undefined, "Target.setAutoAttach", auto);
    await new Promise((r) => setTimeout(r, 100));
    for (let i = 0; i < attached.length; i++) {
      await sendTo(attached[i].session, "Target.setAutoAttach", auto).catch(() => undefined);
      await new Promise((r) => setTimeout(r, 50));
    }
  } catch {
    /* no child sessions: only frames of the same process */
  } finally {
    api.debugger.onEvent.removeListener(onEvent);
  }
  const remote = new Set(attached.map((a) => a.frameId));
  const docs: Doc[] = [];
  // Each session's frame tree: its own frames get a script world, the frames of other sites
  // (sessions of their own) are found there to know their parent and depth.
  const visit = async (session: string | undefined, base: number) => {
    await sendTo(session, "DOM.enable").catch(() => undefined);
    const { frameTree } = await sendTo<{ frameTree: FrameTree }>(session, "Page.getFrameTree");
    const walk = async (node: FrameTree, depth: number, world: number | undefined) => {
      for (const child of node.childFrames ?? []) {
        const id = child.frame.id;
        if (remote.has(id)) continue;
        const made = await sendTo<{ executionContextId: number }>(
          session,
          "Page.createIsolatedWorld",
          { frameId: id, worldName: "tabfolio-layout" },
        ).catch(() => null);
        if (!made) continue;
        const doc: Doc = {
          session,
          context: made.executionContextId,
          frameId: id,
          owner: { session, context: world },
          depth: depth + 1,
        };
        docs.push(doc);
        await walk(child, depth + 1, made.executionContextId);
      }
    };
    await walk(frameTree, base, undefined);
    return frameTree;
  };
  await visit(undefined, 0).catch(() => undefined);
  // Parents are attached before their children, so each frame's parent is known by then.
  for (const a of attached) {
    const owner = await findOwner(a.frameId);
    if (!owner) continue;
    docs.push({ session: a.session, frameId: a.frameId, owner, depth: owner.depth + 1 });
    await visit(a.session, owner.depth + 1).catch(() => undefined);
  }
  return docs;

  /** The <iframe> of a frame of another site: which session has it, and in which script world
   *  (the document's own, or the world made for one of its same-process frames). */
  async function findOwner(frameId: string) {
    for (const s of [undefined, ...attached.map((a) => a.session)]) {
      const r = await sendTo<{ backendNodeId: number }>(s, "DOM.getFrameOwner", {
        frameId,
      }).catch(() => null);
      if (!r) continue;
      const own = docs.find((d) => d.session === s && !d.context);
      const worlds: { context?: number; depth: number }[] = [
        { depth: s ? (own?.depth ?? 1) : 0 },
        ...docs.filter((d) => d.session === s && d.context),
      ];
      for (const w of worlds) {
        const node = await sendTo<{ object: { objectId: string } }>(s, "DOM.resolveNode", {
          backendNodeId: r.backendNodeId,
          executionContextId: w.context,
        }).catch(() => null);
        if (!node) continue;
        const here = await sendTo<{ result: { value: boolean } }>(s, "Runtime.callFunctionOn", {
          objectId: node.object.objectId,
          functionDeclaration: "function () { return this.ownerDocument === document; }",
          returnByValue: true,
        }).catch(() => null);
        if (here?.result.value) return { session: s, context: w.context, depth: w.depth };
      }
    }
    return undefined;
  }
}

const PAPER_INCHES: Record<Exclude<Paper, "long">, [number, number]> = {
  a4: [210 / 25.4, 297 / 25.4],
  letter: [8.5, 11],
};
/** Pages in a PDF made by Chrome (base64). */
export function pdfPages(data: string): number {
  return (atob(data).match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length;
}

export async function pagePdf(
  api: typeof chrome,
  tabId: number,
  o: PdfOptions = {},
): Promise<string> {
  const paper = o.paper ?? "long";
  return laidOut(
    api,
    tabId,
    { ...o, paged: paper !== "long", print: true },
    async ({ send, width, height }) => {
      const common = {
        printBackground: true,
        preferCSSPageSize: false,
        generateTaggedPDF: true,
        generateDocumentOutline: true,
      };
      if (paper === "long") {
        const print = async (h: number) =>
          (
            await send<{ data: string }>("Page.printToPDF", {
              ...common,
              paperWidth: width / 96,
              paperHeight: h / 96,
              marginTop: 0,
              marginBottom: 0,
              marginLeft: 0,
              marginRight: 0,
              scale: 1,
            })
          ).data;
        const whole = Math.min(height, MAX_PAGE);
        const first = await print(whole);
        if (height > MAX_PAGE || pdfPages(first) <= 1) return first;
        // Print measures text a little differently from the screen, so lines can wrap elsewhere
        // and the page come out taller than on screen: a second page with the last lines or the
        // footer. The paper grows until it all fits, then shrinks to the shortest that fits.
        let lo = whole;
        let hi = 0;
        let fit = "";
        for (let grow = 64; grow <= Math.max(2048, whole / 2) && !hi; grow *= 4) {
          const h = Math.min(whole + grow, MAX_PAGE);
          const d = await print(h);
          if (pdfPages(d) <= 1) [hi, fit] = [h, d];
          else if (h === MAX_PAGE) break;
          else lo = h;
        }
        // Never fits (page breaks set by the page's style): keep the page at the screen's height.
        if (!hi) return first;
        while (hi - lo > 8) {
          const mid = Math.ceil((lo + hi) / 2);
          const d = await print(mid);
          if (pdfPages(d) <= 1) [hi, fit] = [mid, d];
          else lo = mid;
        }
        return fit;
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
    },
  );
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
