// Injected into every frame of a page being saved (see save.ts). It writes the page as it is on
// screen into one HTML file that needs nothing else: the current DOM (not the HTML first served),
// open and closed shadow roots as declarative shadow DOM, the rules scripts added to style sheets,
// adopted style sheets, what was typed into forms, canvas pixels, and every image, font and style
// sheet as data. Scripts are left out, so the copy stays as it was captured. Frames are matched to
// their <iframe> by a token the parent sends them and are put back as srcdoc by save.ts.
import { pageMarkdown, type PageText } from "./markdown.ts";
import { autoScroll } from "./scroll.ts";

export interface SerializeOptions {
  /** Keep <script> elements and on* attributes (off by default: the copy is a still picture). */
  keepScripts?: boolean;
  /** Largest resource (bytes) worth putting in the file; bigger ones stay links. */
  maxResource?: number;
  /** Only what is selected (the rest of the page left out, its styles kept). */
  selection?: boolean;
}
export interface FrameResult {
  /** The token this frame received from its parent; null for the top frame. */
  token: string | null;
  html: string;
  url: string;
  resources: number;
  failed: number;
  /** Up to 20 addresses that could not be had (they stay links). */
  missing: string[];
}
interface Capture {
  tag(): number;
  scroll(maxMs?: number): Promise<void>;
  serialize(o?: SerializeOptions): Promise<FrameResult>;
  markdown(o?: { selection?: boolean }): PageText;
}
type Fetched = { data: string; type: string } | null;

const G = globalThis as unknown as { __tabfolioCapture?: Capture };
const api: typeof chrome = (globalThis as { browser?: typeof chrome }).browser ?? chrome;

if (!G.__tabfolioCapture) {
  let myToken: string | null = null;
  const frameTokens = new WeakMap<Element, string>();
  addEventListener(
    "message",
    (e) => {
      const d = e.data as { tabfolioFrame?: unknown } | null;
      if (d && typeof d === "object" && typeof d.tabfolioFrame === "string" && e.source === parent)
        myToken = d.tabfolioFrame;
    },
    true,
  );
  G.__tabfolioCapture = {
    // Give each child frame a token, so that its capture can be put back in the right <iframe>.
    tag() {
      let n = 0;
      const visit = (root: Document | ShadowRoot) => {
        for (const el of root.querySelectorAll("iframe, frame")) {
          const token = crypto.randomUUID();
          frameTokens.set(el, token);
          (el as HTMLIFrameElement).contentWindow?.postMessage({ tabfolioFrame: token }, "*");
          n++;
        }
        for (const el of root.querySelectorAll("*")) {
          const sr = shadowOf(el);
          if (sr) visit(sr);
        }
      };
      visit(document);
      return n;
    },
    scroll: (maxMs) => autoScroll(maxMs),
    markdown: (o) => pageMarkdown(o),
    async serialize(o = {}) {
      const w = new Writer(o, frameTokens);
      const html = w.document(document);
      return { token: myToken, url: location.href, ...(await w.finish(html)) };
    },
  };
}

function shadowOf(el: Element): ShadowRoot | null {
  const dom = (api as { dom?: { openOrClosedShadowRoot?(e: Element): ShadowRoot | null } }).dom;
  try {
    return dom?.openOrClosedShadowRoot?.(el) ?? el.shadowRoot;
  } catch {
    return el.shadowRoot;
  }
}

const VOID = new Set(
  "area base br col embed hr img input link meta source track wbr param keygen frame".split(" "),
);
const RAW = new Set("style script xmp iframe noembed noframes plaintext noscript".split(" "));
const DROP_LINK =
  /(^|\s)(preload|prefetch|modulepreload|preconnect|dns-prefetch|prerender|manifest|serviceworker)(\s|$)/i;
// Browsers ignore tabs, line breaks and leading controls in addresses: so does this test.
/* eslint-disable no-control-regex -- leading controls are what browsers skip */
const SCRIPT_URL =
  /^[\u0000-\u0020]*(j[\s]*a[\s]*v[\s]*a[\s]*s[\s]*c[\s]*r[\s]*i[\s]*p[\s]*t|v[\s]*b[\s]*s[\s]*c[\s]*r[\s]*i[\s]*p[\s]*t)[\s]*:/i;
/* eslint-enable no-control-regex */
const URLISH =
  /^(href|xlink:href|src|action|formaction|data|poster|background|cite|longdesc|to|values|from|by)$/i;
const URL_ATTRS = new Set(["href", "src", "action", "formaction", "cite", "data", "longdesc"]);
const escText = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\u00a0/g, "&nbsp;");
const escAttr = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/\u00a0/g, "&nbsp;");

function absolute(url: string, base: string): string {
  try {
    return new URL(url, base).href;
  } catch {
    return url;
  }
}

// Same-origin pages come with the page's own cookies; others through the extension, which may
// read any site once the user allowed it. At most six at a time.
let active = 0;
const waiting: (() => void)[] = [];
async function limited<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= 6) await new Promise<void>((r) => waiting.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiting.shift()?.();
  }
}
function readAsDataURL(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
async function fetchResource(url: string, text: boolean, max: number): Promise<Fetched> {
  if (url.startsWith("data:")) return text ? null : { data: url, type: "" };
  if (!/^(https?|blob):/i.test(url)) return null;
  const own = url.startsWith("blob:") || new URL(url).origin === location.origin;
  if (own) {
    try {
      const res = await limited(() => fetch(url, { credentials: "include", cache: "force-cache" }));
      if (res.ok) {
        const type = res.headers.get("content-type") ?? "";
        if (text) return { data: await res.text(), type };
        const blob = await res.blob();
        if (blob.size > max) return null;
        return { data: await readAsDataURL(fixType(blob, url)), type };
      }
    } catch {
      /* try through the extension */
    }
    if (url.startsWith("blob:")) return null;
  }
  try {
    const reply = (await limited(() =>
      api.runtime.sendMessage({ op: "captureFetch", url, text, max }),
    )) as Fetched | undefined;
    return reply ?? null;
  } catch {
    return null;
  }
}
// A server that says nothing useful about an SVG makes it unusable as an image: name it.
function fixType(blob: Blob, url: string): Blob {
  if (blob.type && blob.type !== "application/octet-stream" && blob.type !== "text/plain")
    return blob;
  const ext = /\.([a-z0-9]+)(?:[?#]|$)/i.exec(url)?.[1]?.toLowerCase();
  const type = ext ? EXT_TYPES[ext] : undefined;
  return type ? new Blob([blob], { type }) : blob;
}
const EXT_TYPES: Record<string, string> = {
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
};

const URL_RE = /url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)'"\s]*))\s*\)/gi;
const IMPORT_RE =
  /@import\s+(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]*))\s*\)|"([^"]*)"|'([^']*)')\s*([^;]*);/gi;

class Writer {
  private n = 0;
  private readonly nonce = Math.random().toString(36).slice(2);
  private readonly slots: Promise<string>[] = [];
  private readonly cache = new Map<string, Promise<Fetched>>();
  private readonly max: number;
  private resources = 0;
  private failed = 0;
  private readonly missing: string[] = [];
  private readonly fonts: FontFace[];
  private readonly sprites = new Map<string, Promise<string | null>>();
  private readonly spriteDefs: string[] = [];
  /** Large images used by style sheets, each kept once as a custom property on :root. */
  private readonly shared = new Map<string, string>();
  /** Whether a selector matches anything, per document or shadow root. */
  private readonly matched = new WeakMap<Node, Map<string, boolean>>();
  private readonly range: Range | null;

  private readonly o: SerializeOptions;
  private readonly frameTokens: WeakMap<Element, string>;

  constructor(o: SerializeOptions, frameTokens: WeakMap<Element, string>) {
    this.o = o;
    this.frameTokens = frameTokens;
    this.max = o.maxResource ?? 40 * 1024 * 1024;
    this.fonts = [...((document as Document & { fonts?: FontFaceSet }).fonts ?? [])] as FontFace[];
    const sel = o.selection ? getSelection() : null;
    this.range = sel && sel.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null;
  }
  private get mark(): string {
    return "\uE000" + this.nonce + ":shared\uE001";
  }

  /** A placeholder now, its value once `p` settles. */
  private later(p: Promise<string>): string {
    this.slots.push(p);
    return "" + this.nonce + ":" + this.n++ + "";
  }
  private fetch(url: string, text = false): Promise<Fetched> {
    const key = (text ? "t:" : "b:") + url;
    let p = this.cache.get(key);
    if (!p) {
      p = fetchResource(url, text, this.max).then((r) => {
        if (r) this.resources++;
        else {
          this.failed++;
          if (this.missing.length < 20) this.missing.push(url);
        }
        return r;
      });
      this.cache.set(key, p);
    }
    return p;
  }
  /** A resource as a data URL, or its absolute address when it cannot be had. */
  private async dataURL(url: string, base: string): Promise<string> {
    if (!url || url.startsWith("data:") || url.startsWith("#")) return url;
    const abs = absolute(url, base);
    return (await this.fetch(abs))?.data ?? abs;
  }
  /** For an attribute value: the data URL, escaped for an attribute when it arrives. */
  private resource(url: string, base: string): string {
    return this.later(this.dataURL(url, base).then(escAttr));
  }

  // ---------------------------------------------------------------------------------- CSS
  /** A style sheet's rules as text, with its imports, images and fonts inside. */
  private async sheetCSS(
    sheet: CSSStyleSheet,
    base: string,
    root: Root,
    depth = 0,
  ): Promise<string> {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      // Another site's sheet without CORS: read the text through the extension.
      if (!sheet.href) return "";
      const got = await this.fetch(sheet.href, true);
      return got ? this.textCSS(got.data, sheet.href, root, depth) : "";
    }
    return this.rulesCSS(rules, base, root, depth);
  }
  private async rulesCSS(
    rules: CSSRuleList,
    base: string,
    root: Root,
    depth: number,
  ): Promise<string> {
    const imports: Promise<string>[] = [];
    const own: string[] = [];
    for (const r of rules) {
      if (r instanceof CSSImportRule) {
        const href = r.href ? absolute(r.href, base) : "";
        const media = r.media?.mediaText ?? "";
        imports.push(
          (async () => {
            if (depth > 6) return "";
            let inner = "";
            if (r.styleSheet)
              inner = await this.sheetCSS(r.styleSheet, href || base, root, depth + 1);
            else if (href) {
              const got = await this.fetch(href, true);
              if (got) inner = await this.textCSS(got.data, href, root, depth + 1);
            }
            return media && media !== "all" ? `@media ${media}{${inner}}` : inner;
          })(),
        );
      } else own.push(...this.keptRules([r], root));
    }
    const parts = await Promise.all([...imports, this.urlsCSS(own.join("\n"), base)]);
    return parts.join("\n");
  }
  /** Style sheet text as written: imports put inside, unused fonts out, url()s as data. The
   *  text is kept as written, not re-serialised by the CSSOM, which loses declarations (a
   *  shorthand with var() overridden in part serialises its longhands as empty values). */
  private async textCSS(text: string, base: string, root: Root, depth = 0): Promise<string> {
    const imports: Promise<string>[] = [];
    let rest = text.replace(IMPORT_RE, (_m, a, b, c, d, e, media: string) => {
      const href = absolute(a ?? b ?? c ?? d ?? e ?? "", base);
      imports.push(
        (async () => {
          if (depth > 6) return "";
          const got = await this.fetch(href, true);
          const inner = got ? await this.textCSS(got.data, href, root, depth + 1) : "";
          const m = media.trim();
          return m && !/^(layer|supports)\b/i.test(m) ? `@media ${m}{${inner}}` : inner;
        })(),
      );
      return "";
    });
    rest = pruneCSS(rest, (prelude, body) => this.keepText(root, prelude, body));
    return (await Promise.all([...imports, this.urlsCSS(rest, base)])).join("\n");
  }
  /** A sheet that came with text (a <style>, a <link>): that text, unless scripts changed its
   *  rules since (CSS-in-JS inserts rules into an empty <style>): then what the CSSOM holds. */
  private async ownSheet(
    sheet: CSSStyleSheet | null,
    text: string | null,
    base: string,
    root: Root,
  ): Promise<string> {
    if (text !== null) {
      let live = -1;
      try {
        live = sheet ? sheet.cssRules.length : -1;
      } catch {
        /* another site's sheet: its text is all there is */
      }
      if (live < 0 || live === ruleCount(text)) return this.textCSS(text, base, root);
    }
    return sheet ? this.sheetCSS(sheet, base, root) : "";
  }
  /** Every url() made a data URL; custom elements counted as defined (their scripts are gone). */
  private async urlsCSS(css: string, base: string): Promise<string> {
    const found = new Map<string, Promise<string>>();
    for (const m of css.matchAll(URL_RE)) {
      const raw = m[1] ?? m[2] ?? m[3] ?? "";
      const url = raw.replace(/\\(.)/g, "$1");
      if (!found.has(raw)) found.set(raw, this.dataURL(url, base));
    }
    const done = new Map<string, string>();
    await Promise.all([...found].map(async ([k, p]) => done.set(k, await p)));
    // @font-face descriptors cannot take var(): their fonts stay where they are.
    const faces = [...css.matchAll(/@font-face\s*\{[^}]*\}/gi)].map(
      (m) => [m.index, m.index + m[0].length] as const,
    );
    const inFace = (at: number) => faces.some(([a, b]) => at > a && at < b);
    return css
      .replace(URL_RE, (m, a, b, c, at: number) => {
        const v = done.get(a ?? b ?? c ?? "");
        if (v === undefined) return m;
        const url = `url("${v.replace(/["\\\n]/g, (x) => "\\" + x)}")`;
        if (v.length < SHARE_FROM || !v.startsWith("data:") || inFace(at)) return url;
        let name = this.shared.get(url);
        if (!name) this.shared.set(url, (name = "--tf-r" + this.shared.size));
        return `var(${name})`;
      })
      .replace(/:not\(\s*:defined\s*\)/g, ":not(*)")
      .replace(/:defined\b/g, ":is(*)");
  }
  // A @font-face of a subset (unicode-range) the page never needed is left out: Google Fonts
  // declares dozens of them and the browser fetched only those in use. A font the page could
  // not load (another site's font without CORS) is left out too: the page was shown without it.
  private fontUsed(rule: CSSFontFaceRule): boolean | "failed" {
    return this.fontWanted(
      rule.style.getPropertyValue("font-family"),
      rule.style.getPropertyValue("unicode-range"),
    );
  }
  /** Keep a face? "failed": it could not be loaded in the page, so the copy keeps it failing
   *  (its address emptied): text then gets the same fallback, line heights included. */
  private fontWanted(familyText: string, rangeText: string): boolean | "failed" {
    const family = norm(familyText);
    const same = this.fonts.filter((f) => norm(f.family) === family);
    if (!same.length) return true;
    // Never needed: no text uses it.
    if (same.every((f) => f.status === "unloaded")) return false;
    if (same.every((f) => f.status === "error" || f.status === "unloaded")) return "failed";
    const range = rangeText.trim();
    if (!range) return true;
    const r = ranges(range);
    return same.some(
      (f) => f.status !== "unloaded" && f.status !== "error" && ranges(f.unicodeRange) === r,
    );
  }
  private style(css: Promise<string>, attrs = ""): string {
    return (
      `<style${attrs}>` +
      this.later(css.then((t) => t.replace(/<\/style/gi, "<\\/style"))) +
      "</style>"
    );
  }
  private adopted(root: Document | ShadowRoot, base: string): string {
    return (root.adoptedStyleSheets ?? [])
      .filter((s) => !s.disabled)
      .map((s) => this.style(this.sheetCSS(s, base, root)))
      .join("");
  }

  // ------------------------------------------------------------------------------ the DOM
  document(doc: Document): string {
    const dt = doc.doctype;
    let out = "";
    if (dt)
      out +=
        `<!DOCTYPE ${dt.name}` +
        (dt.publicId ? ` PUBLIC "${dt.publicId}"` : "") +
        (dt.systemId ? (dt.publicId ? "" : " SYSTEM") + ` "${dt.systemId}"` : "") +
        ">";
    out += `\n<!-- Saved by Tabfolio from ${escText(location.href).replace(/--/g, "-‐")} on ${new Date().toISOString()} -->\n`;
    return out + this.element(doc.documentElement);
  }
  private children(node: Node, raw: boolean): string {
    let out = "";
    for (let c = node.firstChild; c; c = c.nextSibling)
      if (this.wanted(c)) out += this.node(c, raw);
    return out;
  }
  /** With a selection, only what it touches inside <body> (the head stays whole). */
  private wanted(n: Node): boolean {
    const r = this.range;
    if (!r || !document.body?.contains(n) || n === document.body) return true;
    try {
      return r.intersectsNode(n);
    } catch {
      return true;
    }
  }
  private node(n: Node, raw: boolean): string {
    if (n.nodeType === Node.TEXT_NODE || n.nodeType === Node.CDATA_SECTION_NODE) {
      let text = n.nodeValue ?? "";
      const r = this.range;
      if (r && n === r.endContainer) text = text.slice(0, r.endOffset);
      if (r && n === r.startContainer) text = text.slice(r.startOffset);
      return raw ? text : escText(text);
    }
    if (n.nodeType === Node.ELEMENT_NODE) return this.element(n as Element);
    return "";
  }
  private element(el: Element): string {
    const tag = el.localName;
    const html = el.namespaceURI === "http://www.w3.org/1999/xhtml";
    const base = el.baseURI || location.href;
    if (html) {
      if (tag === "script" && !this.o.keepScripts) return "";
      // Plug-in content can run code of its own: left out of a still copy.
      if (!this.o.keepScripts && (tag === "object" || tag === "embed" || tag === "applet"))
        return "";
      if (tag === "base") return "";
      if (tag === "meta") {
        const eq = (el.getAttribute("http-equiv") ?? "").toLowerCase();
        if (
          el.hasAttribute("charset") ||
          eq === "content-security-policy" ||
          eq === "refresh" ||
          eq === "content-type"
        )
          return "";
      }
      if (tag === "link") return this.link(el as HTMLLinkElement, base);
      if (tag === "style") return this.styleElement(el as HTMLStyleElement, base);
      if (tag === "source" && el.parentElement?.localName === "picture") return "";
    } else if (tag === "style" && el.namespaceURI === "http://www.w3.org/2000/svg")
      return this.styleElement(el as unknown as HTMLStyleElement, base);
    else if (tag === "script") return "";
    // SVG animations can set a link to a javascript: address.
    else if (
      !this.o.keepScripts &&
      (tag === "set" || tag === "animate") &&
      /href/i.test(el.getAttribute("attributeName") ?? "")
    )
      return "";

    let out = "<" + tag + this.attributes(el, base, html);
    out += ">";
    if (html && el === document.head) out += '<meta charset="utf-8">' + this.mark;
    const sr = shadowOf(el);
    if (sr) {
      out +=
        `<template shadowrootmode="${sr.mode}"` +
        (sr.delegatesFocus ? " shadowrootdelegatesfocus" : "") +
        ">" +
        this.children(sr, false) +
        this.adopted(sr, base) +
        "</template>";
    }
    if (html && VOID.has(tag)) return out;
    if (html && tag === "textarea") out += escText((el as HTMLTextAreaElement).value);
    else if (html && tag === "template")
      out += this.children((el as HTMLTemplateElement).content, false);
    else out += this.children(el, html && RAW.has(tag));
    if (html && el === document.body) {
      out += this.adopted(document, location.href);
      // Symbols of other files that <use> elements above point to, once all are fetched.
      out += this.later(
        Promise.all([...this.sprites.values()]).then(() =>
          this.spriteDefs.length
            ? `<svg style="display:none" aria-hidden="true">${this.spriteDefs.join("")}</svg>`
            : "",
        ),
      );
    }
    return out + "</" + tag + ">";
  }
  private attributes(el: Element, base: string, html: boolean): string {
    const tag = el.localName;
    const a = new Map<string, string | null>();
    for (const at of el.attributes) a.set(at.name, escAttr(at.value));
    const drop = (k: string) => a.delete(k);
    if (!this.o.keepScripts)
      for (const k of [...a.keys()]) {
        if (/^on/i.test(k)) drop(k);
        // A javascript: address would run in the saved file when followed.
        else if (SCRIPT_URL.test(el.getAttribute(k) ?? "") && URLISH.test(k)) {
          // A link keeps its look (and stays a link) with an address that goes nowhere.
          if (k.toLowerCase() === "href" && (tag === "a" || tag === "area")) a.set(k, "#");
          else drop(k);
        }
      }
    for (const k of [...a.keys()]) {
      if (URL_ATTRS.has(k.toLowerCase()) && html) {
        const v = el.getAttribute(k) ?? "";
        if (a.get(k) === "#" && v !== "#") continue; // a script address replaced above
        if (
          v &&
          !SCRIPT_URL.test(v) &&
          !/^\s*(data|mailto|tel|blob|about):/i.test(v) &&
          !v.startsWith("#")
        )
          a.set(k, escAttr(absolute(v, base)));
      }
    }
    if (a.has("style"))
      a.set("style", this.later(this.urlsCSS(el.getAttribute("style")!, base).then(escAttr)));
    if (html) {
      switch (tag) {
        case "img": {
          const img = el as HTMLImageElement;
          const src =
            img.currentSrc || img.getAttribute("src") || firstSrcset(img.getAttribute("srcset"));
          drop("srcset");
          drop("sizes");
          drop("loading");
          if (!src) break;
          // A <source> that was chosen gives its own width and height to the picture.
          const chosen = [
            ...(img.parentElement?.localName === "picture"
              ? img.parentElement.querySelectorAll("source")
              : []),
          ].find((s) =>
            srcsetList(s.getAttribute("srcset")).some(
              (c) => absolute(c.url, base) === absolute(src, base),
            ),
          );
          for (const k of ["width", "height"])
            if (chosen?.hasAttribute(k)) a.set(k, escAttr(chosen.getAttribute(k)!));
          // A picture chosen for a dense screen (2x, or by width) is shown smaller than its
          // pixels: the copy says so with a one-entry srcset, or it would show it larger.
          const d = density(img, absolute(src, base), base);
          if (d && Math.abs(d - 1) > 0.01) {
            drop("src");
            a.set("srcset", this.later(this.dataURL(src, base).then((u) => escAttr(u) + ` ${d}x`)));
          } else a.set("src", this.resource(src, base));
          break;
        }
        case "input": {
          const input = el as HTMLInputElement;
          const type = input.type;
          if (type === "checkbox" || type === "radio") {
            if (input.checked) a.set("checked", "");
            else drop("checked");
          } else if (type === "image") {
            if (el.getAttribute("src")) a.set("src", this.resource(el.getAttribute("src")!, base));
          } else if (type !== "password" && type !== "file") a.set("value", escAttr(input.value));
          break;
        }
        case "option":
          if ((el as HTMLOptionElement).selected) a.set("selected", "");
          else drop("selected");
          break;
        case "canvas":
          try {
            const url = (el as HTMLCanvasElement).toDataURL();
            const keep = a.get("style") ?? "";
            // Escaped here, as the loop below leaves values alone.
            a.set(
              "style",
              keep + escAttr(`;background:url("${url}") 0 0/100% 100% no-repeat !important`),
            );
          } catch {
            /* a canvas with another site's pixels cannot be read */
          }
          break;
        case "video":
          if (el.getAttribute("poster"))
            a.set("poster", this.resource(el.getAttribute("poster")!, base));
          drop("autoplay");
          break;
        case "iframe":
        case "frame": {
          const token = this.frameTokens.get(el);
          if (token) a.set("data-tabfolio-frame", token);
          drop("loading");
          // A frame's own page is put back from its copy (scripts removed). Inline pages the copy
          // could not reach would keep their scripts, so they are left out.
          if (!this.o.keepScripts) {
            drop("srcdoc");
            if (!framePageAllowed(el.getAttribute("src"), base)) drop("src");
          }
          break;
        }
        case "body":
        case "table":
        case "td":
        case "th":
          if (el.getAttribute("background"))
            a.set("background", this.resource(el.getAttribute("background")!, base));
          break;
      }
    } else {
      // SVG: pictures inside, and <use> of another file's symbol copied into this page.
      const key = a.has("href") ? "href" : a.has("xlink:href") ? "xlink:href" : "";
      const v = key ? (el.getAttribute(key) ?? "") : "";
      if (tag === "image" && v) a.set(key, this.resource(v, base));
      else if (tag === "use" && v && !v.startsWith("#"))
        a.set(key, this.later(this.sprite(absolute(v, base)).then(escAttr)));
    }
    // Values are escaped where they are set: resolved slots arrive escaped, the rest is escaped now.
    let out = "";
    for (const [k, v] of a) out += v === null || v === "" ? " " + k : ` ${k}="${v}"`;
    return out;
  }
  private sprite(url: string): Promise<string> {
    const [file, id] = url.split("#");
    if (!id) return Promise.resolve(url);
    let p = this.sprites.get(url);
    if (!p) {
      p = (async () => {
        const got = await this.fetch(file, true);
        if (!got) return null;
        const doc = new DOMParser().parseFromString(got.data, "image/svg+xml");
        const found = doc.getElementById(id);
        if (!found) return null;
        const local =
          "tf-" + this.nonce + "-" + this.sprites.size + "-" + id.replace(/[^\w-]/g, "");
        const copy = found.cloneNode(true) as Element;
        copy.setAttribute("id", local);
        if (copy.localName === "symbol" || copy.localName === "svg") {
          this.spriteDefs.push(new XMLSerializer().serializeToString(copy));
        } else this.spriteDefs.push(`<defs>${new XMLSerializer().serializeToString(copy)}</defs>`);
        return "#" + local;
      })();
      this.sprites.set(url, p);
    }
    return p.then((x) => x ?? url);
  }
  private link(el: HTMLLinkElement, base: string): string {
    const rel = el.rel || "";
    if (DROP_LINK.test(rel)) return "";
    if (/(^|\s)stylesheet(\s|$)/i.test(rel)) {
      const sheet = el.sheet;
      if (!sheet || sheet.disabled || el.disabled) return "";
      const href = el.href || base;
      const root = el.getRootNode() as Root;
      const css = this.fetch(href, true).then((got) =>
        this.ownSheet(sheet, got?.data ?? null, href, root),
      );
      return this.style(css, this.sheetAttrs(el));
    }
    let out = "<link" + this.attributes(el, base, true);
    if (/(^|\s)(icon|apple-touch-icon|shortcut)(\s|$)/i.test(rel) && el.href)
      out = out.replace(/ href="[^"]*"/, ` href="${this.resource(el.href, base)}"`);
    return out + ">";
  }
  /** The attributes a sheet keeps as a <style>: its id, class, title and data-*, and media. */
  private sheetAttrs(el: Element): string {
    let out = "";
    for (const a of el.attributes)
      if (
        /^(id|class|title|media|data-[\w-]+)$/i.test(a.name) &&
        !(a.name === "media" && a.value === "all")
      )
        out += ` ${a.name}="${escAttr(a.value)}"`;
    return out;
  }
  private styleElement(el: HTMLStyleElement, base: string): string {
    const sheet = el.sheet;
    if (sheet?.disabled) return "";
    const css = this.ownSheet(sheet ?? null, el.textContent ?? "", base, el.getRootNode() as Root);
    return this.style(css, this.sheetAttrs(el));
  }

  // ------------------------------------------------------------------- rules left out
  // A style rule whose selectors match nothing on the page is left out with its images: the
  // copy has no scripts, so nothing can come to match it later. States a user brings about
  // (:hover, :focus, …) and pseudo-elements count as matching when the rest does.
  private matches(root: Root, selectors: string): boolean {
    if (this.o.keepScripts) return true;
    let seen = this.matched.get(root);
    if (!seen) this.matched.set(root, (seen = new Map()));
    let yes = seen.get(selectors);
    if (yes === undefined) {
      yes = splitSelectors(selectors).some((s) => selectorMatches(root, s));
      seen.set(selectors, yes);
    }
    return yes;
  }
  /** For text sheets (pruneCSS): keep this rule? */
  private keepText(root: Root, prelude: string, body: string): boolean | string {
    const at = /^@([\w-]+)/.exec(prelude)?.[1]?.toLowerCase();
    if (at === "font-face") {
      const family = /font-family\s*:\s*([^;}]+)/i.exec(body)?.[1] ?? "";
      const range = /unicode-range\s*:\s*([^;}]+)/i.exec(body)?.[1] ?? "";
      const want = this.fontWanted(family, range);
      return want === "failed" ? failedFace(body) : want;
    }
    if (at) return true;
    return this.matches(root, prelude);
  }
  /** For sheets read from the CSSOM: the text of the rules to keep. */
  private keptRules(rules: Iterable<CSSRule>, root: Root): string[] {
    const out: string[] = [];
    for (const r of rules) {
      if (r instanceof CSSFontFaceRule) {
        const want = this.fontUsed(r);
        if (want === "failed") {
          const body = /\{([\s\S]*)\}\s*$/.exec(r.cssText)?.[1] ?? "";
          out.push("@font-face{" + failedFace(body) + "}");
        } else if (want) out.push(r.cssText);
      } else if (r instanceof CSSStyleRule) {
        if (this.matches(root, r.selectorText)) out.push(r.cssText);
      } else if (
        typeof CSSGroupingRule !== "undefined" &&
        r instanceof CSSGroupingRule &&
        /^@(media|supports|layer|container|scope|starting-style)\b/i.test(r.cssText)
      ) {
        const inner = this.keptRules(r.cssRules, root);
        if (inner.length)
          out.push(r.cssText.slice(0, r.cssText.indexOf("{")) + "{" + inner.join("\n") + "}");
      } else out.push(r.cssText);
    }
    return out;
  }

  async finish(
    html: string,
  ): Promise<{ html: string; resources: number; failed: number; missing: string[] }> {
    // Slots can add slots (sprites, nested sheets), so wait until none are new.
    let seen = -1;
    const values: string[] = [];
    while (seen !== this.slots.length) {
      seen = this.slots.length;
      const got = await Promise.all(this.slots.map((p) => p.catch(() => "")));
      values.splice(0, values.length, ...got);
    }
    const re = new RegExp("" + this.nonce + ":(\\d+)", "g");
    // A slot's value may hold other slots (a style attribute inside a sprite): resolve twice.
    let out = html;
    for (let i = 0; i < 3 && re.test(out); i++) {
      re.lastIndex = 0;
      out = out.replace(re, (_m, k: string) => values[Number(k)] ?? "");
    }
    const defs = this.shared.size
      ? "<style>:root{" +
        [...this.shared].map(([url, name]) => `${name}:${url};`).join("") +
        "}</style>"
      : "";
    out = out.includes(this.mark) ? out.replace(this.mark, () => defs) : out + defs;
    return { html: out, resources: this.resources, failed: this.failed, missing: this.missing };
  }
}

type Root = Document | ShadowRoot;
/** Data URLs at least this long, in style sheets, are written once (custom property). */
const SHARE_FROM = 2000;

// Pseudo-elements, and states that only a user brings about.
const PSEUDO_ELEMENT =
  /::[\w-]+(?:\((?:[^()]|\([^()]*\))*\))?|:(?:before|after|first-line|first-letter)(?![\w-])/gi;
const USER_STATE =
  /:(?:hover|focus|focus-visible|focus-within|active|visited|target|target-within|current|past|future|popover-open|open|closed|modal|fullscreen|picture-in-picture|playing|paused|seeking|buffering|stalled|muted|volume-locked|user-invalid|user-valid|autofill|drop|-webkit-[\w-]+|-moz-[\w-]+)(?![\w-])(?:\([^)]*\))?/gi;
/** A selector list cut at its top-level commas. */
function splitSelectors(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  for (let i = 0; i < list.length; i++) {
    const ch = list[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "\\") i++;
    else if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    else if (ch === "," && depth === 0) {
      out.push(list.slice(start, i));
      start = i + 1;
    }
  }
  out.push(list.slice(start));
  return out.map((s) => s.trim()).filter(Boolean);
}
function selectorMatches(root: Root, selector: string): boolean {
  // Selectors about the shadow tree's host, slots or nesting cannot be asked here: kept.
  if (/:host|::?slotted|::?part|&|:root/i.test(selector)) return true;
  PSEUDO_ELEMENT.lastIndex = USER_STATE.lastIndex = 0;
  const states = USER_STATE.test(selector);
  // Under :not(), taking a state away would turn the answer around.
  if (states && /:not\(/i.test(selector)) return true;
  let s = selector.replace(PSEUDO_ELEMENT, "").replace(USER_STATE, ":is(*)").trim();
  if (!s) return true;
  if (/[>+~]$/.test(s)) s += "*";
  try {
    return root.querySelector(s) !== null;
  } catch {
    return true; // a selector this browser cannot ask about: kept
  }
}
/** CSS text with the rules `keep` refuses left out (inside @media, @supports, @layer and
 *  @container too) and comments gone. The rest is kept exactly as written. */
/** A frame address the copy may keep: a web page or an empty one, as the URL parser reads it
 *  (it drops tabs and line breaks, so "java\tscript:" is javascript: too). */
function framePageAllowed(src: string | null, base: string): boolean {
  if (src === null || src.trim() === "") return true;
  try {
    const u = new URL(src, base);
    return u.protocol === "http:" || u.protocol === "https:" || u.href === "about:blank";
  } catch {
    return false;
  }
}
/** A @font-face body with its sources replaced by one that fails at once, offline. */
function failedFace(body: string): string {
  return body.replace(/(^|;)\s*src\s*:[^;]*(?=;|$)/i, "$1src:url(data:font/woff2,)");
}
/** `keep` says whether a rule stays; a string is the body to keep it with. */
export function pruneCSS(
  css: string,
  keep: (prelude: string, body: string) => boolean | string,
): string {
  let out = "";
  let i = 0;
  const n = css.length;
  // Index of the character closing the block or statement opened at `from`.
  const skipString = (j: number) => {
    const q = css[j];
    for (j++; j < n && css[j] !== q; j++) if (css[j] === "\\") j++;
    return j;
  };
  while (i < n) {
    // The prelude: up to "{" or ";" at depth 0.
    let j = i;
    let paren = 0;
    let prelude = "";
    let end = -1;
    for (; j < n; j++) {
      const ch = css[j];
      if (ch === "/" && css[j + 1] === "*") {
        const close = css.indexOf("*/", j + 2);
        j = close < 0 ? n : close + 1;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const k = skipString(j);
        prelude += css.slice(j, k + 1);
        j = k;
        continue;
      }
      if (ch === "\\") {
        prelude += css.slice(j, j + 2);
        j++;
        continue;
      }
      if (ch === "(") paren++;
      else if (ch === ")") paren--;
      else if (paren <= 0 && (ch === "{" || ch === ";" || ch === "}")) {
        end = j;
        break;
      }
      prelude += ch;
    }
    if (end < 0) {
      out += prelude;
      break;
    }
    const head = prelude.trim();
    if (css[end] !== "{") {
      // A statement (@charset, @layer a, b;) or a stray "}": kept.
      if (head || css[end] === ";") out += head + css[end];
      i = end + 1;
      continue;
    }
    // The block: up to its matching "}".
    let depth = 1;
    let k = end + 1;
    for (; k < n && depth; k++) {
      const ch = css[k];
      if (ch === "/" && css[k + 1] === "*") {
        const close = css.indexOf("*/", k + 2);
        k = close < 0 ? n : close + 1;
      } else if (ch === '"' || ch === "'") k = skipString(k);
      else if (ch === "\\") k++;
      else if (ch === "{") depth++;
      else if (ch === "}") depth--;
    }
    const body = css.slice(end + 1, k - 1);
    if (
      /^@(media|supports|layer|container|scope|document|-moz-document|starting-style)\b/i.test(head)
    ) {
      const inner = pruneCSS(body, keep);
      if (inner.trim()) out += head + "{" + inner + "}";
    } else {
      const kept = keep(head, body);
      if (kept !== false) out += head + "{" + (typeof kept === "string" ? kept : body) + "}";
    }
    i = k;
  }
  return out;
}

/** How many rules the browser makes of this text (imports included), to tell whether scripts
 *  changed a sheet after it was parsed. */
function ruleCount(text: string): number {
  try {
    const s = new CSSStyleSheet();
    s.replaceSync(text.replace(IMPORT_RE, ""));
    return s.cssRules.length + (text.match(IMPORT_RE)?.length ?? 0);
  } catch {
    return -1;
  }
}
function norm(family: string): string {
  return family
    .trim()
    .replace(/^["']|["']$/g, "")
    .toLowerCase();
}
/** A unicode-range in one spelling: "U+0000-00FF, U+131" and "U+0-FF,U+0131" match. */
function ranges(text: string): string {
  return text
    .split(",")
    .map((part) => {
      const s = part.trim().replace(/^u\+/i, "");
      const [a, b] = s.includes("-")
        ? s.split("-")
        : [s.replace(/\?/g, "0"), s.replace(/\?/g, "f")];
      return parseInt(a, 16) + "-" + parseInt(b ?? a, 16);
    })
    .sort()
    .join(",");
}
/** Candidates of a srcset: address and its "x" or "w" descriptor. */
function srcsetList(srcset: string | null): { url: string; x?: number; w?: number }[] {
  const out: { url: string; x?: number; w?: number }[] = [];
  for (const m of (srcset ?? "").matchAll(
    /\s*([^\s,][^\s]*?)(?:\s+(\d*\.?\d+)([wx]))?\s*(?:,|$)/g,
  )) {
    if (!m[1]) continue;
    const n = Number(m[2]);
    out.push({
      url: m[1].replace(/,$/, ""),
      ...(m[3] === "x" ? { x: n } : m[3] === "w" ? { w: n } : {}),
    });
  }
  return out;
}
/** How many of the picture's pixels go to one CSS pixel when CSS does not size it. */
function density(img: HTMLImageElement, current: string, base: string): number | null {
  const pic = img.parentElement?.localName === "picture" ? img.parentElement : null;
  const lists = [
    img.getAttribute("srcset"),
    ...[...(pic?.querySelectorAll("source") ?? [])].map((s) => s.getAttribute("srcset")),
  ];
  for (const list of lists)
    for (const c of srcsetList(list)) {
      if (absolute(c.url, base) !== current) continue;
      if (c.x) return c.x;
      if (c.w) {
        const shown = img.getBoundingClientRect().width;
        return shown && img.naturalWidth
          ? Math.round((img.naturalWidth / shown) * 1000) / 1000
          : null;
      }
      return null;
    }
  return null;
}
function firstSrcset(srcset: string | null): string {
  return srcset?.trim().split(/\s+/)[0]?.replace(/,$/, "") ?? "";
}
