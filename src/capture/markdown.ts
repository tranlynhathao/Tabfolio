// The readable part of a page as Markdown: the main content (or what is selected), with headings,
// lists, tables, code, quotes, links and images at their full address, and formulas as TeX where
// the page has it (MathML annotations, KaTeX, Wikipedia's math). Menus, sidebars, footers,
// buttons, forms and hidden parts are left out. For notes, and for agents reading a page.

export interface PageText {
  title: string;
  url: string;
  markdown: string;
}

const SKIP = new Set(
  (
    "script style noscript template svg canvas iframe frame object embed button input select " +
    "textarea form nav footer aside dialog head link meta audio video map area"
  ).split(" "),
);
// Parts of a page that are not its content, by name.
const CHROME =
  /(^|[\s_-])(nav|navbar|menu|sidebar|breadcrumbs?|footer|header-nav|toc|cookie|banner|advert|ads|share|social|related|comments?|subscribe|newsletter|popup|modal|skip-link|mw-editsection|noprint|navbox|catlinks)([\s_-]|$)/i;

export function pageMarkdown(o: { selection?: boolean } = {}): PageText {
  const title = (document.title || location.hostname).trim();
  let root: Node;
  const sel = o.selection ? getSelection() : null;
  if (sel && sel.rangeCount && !sel.isCollapsed) {
    const box = document.createElement("div");
    for (let i = 0; i < sel.rangeCount; i++) box.append(sel.getRangeAt(i).cloneContents());
    root = box;
  } else root = mainContent();
  const body = new Md()
    .block(root)
    .replace(/^[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const front =
    "---\n" +
    `title: ${JSON.stringify(title)}\n` +
    `url: ${location.href}\n` +
    `saved: ${new Date().toISOString()}\n` +
    "---\n\n";
  const heading = /^#\s/.test(body) ? "" : `# ${inline(title)}\n\n`;
  return { title, url: location.href, markdown: front + heading + body + "\n" };
}

/** The element that holds the page's text: <article>/<main> or a well-known content box when
 *  they hold most of it, otherwise the smallest element that still holds most of it. */
function mainContent(): Element {
  const body = document.body ?? document.documentElement;
  const textOf = (el: Element) => {
    let n = 0;
    for (const p of el.querySelectorAll("p, pre, li, blockquote, td, h1, h2, h3, dd"))
      n += (p.textContent ?? "").length;
    return n;
  };
  const total = textOf(body) || 1;
  const named = [
    ".markdown-body", // GitHub
    "#mw-content-text", // Wikipedia
    ".ltx_page_main", // arXiv HTML
    "article",
    "main",
    "[role=main]",
    "#content",
    ".post-content",
    ".entry-content",
  ];
  for (const s of named) {
    const found = [...document.querySelectorAll(s)].filter((el) => visible(el));
    const best = found.sort((a, b) => textOf(b) - textOf(a))[0];
    if (best && textOf(best) >= total * 0.5) return withTitle(best);
  }
  // Go down while one child holds nearly all the text.
  let el: Element = body;
  for (;;) {
    const here = textOf(el);
    const next = [...el.children].find((c) => textOf(c) >= here * 0.85);
    if (!next || here < 400) break;
    el = next;
  }
  return el;
}
// The page's own heading just before the content box (Wikipedia, many blogs) is kept with it.
function withTitle(el: Element): Element {
  const h1 = document.querySelector("h1");
  if (!h1 || el.contains(h1) || !visible(h1)) return el;
  if (h1.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) {
    const box = document.createElement("div");
    box.append(h1.cloneNode(true), el.cloneNode(true));
    return box;
  }
  return el;
}

function visible(el: Element): boolean {
  if (!el.isConnected) return true; // a copy (selection): no styles to ask
  if (el.closest("[hidden],[aria-hidden=true]")) return false;
  const s = getComputedStyle(el);
  return s.display !== "none" && s.visibility !== "hidden";
}
const space = (s: string) => s.replace(/[ \t\r\n\u00a0]+/g, " ");
function inline(s: string): string {
  return s.replace(/([\\`*_[\]<>])/g, "\\$1");
}
function abs(url: string | null): string {
  if (!url) return "";
  try {
    return new URL(url, document.baseURI).href;
  } catch {
    return url;
  }
}
/** TeX for a formula, when the page gives it. */
function tex(el: Element): string | null {
  const ann = el.querySelector('annotation[encoding="application/x-tex"]');
  if (ann?.textContent) return ann.textContent.trim();
  if (el.localName === "math" && el.getAttribute("alttext")) return el.getAttribute("alttext")!;
  const img = el.querySelector("img[alt]");
  if (el.classList.contains("mwe-math-element") && img) return img.getAttribute("alt")!.trim();
  return null;
}
function isMath(el: Element): boolean {
  return (
    el.localName === "math" ||
    el.classList.contains("katex") ||
    el.classList.contains("katex-display") ||
    el.classList.contains("mwe-math-element") ||
    el.localName === "mjx-container"
  );
}

class Md {
  private listDepth = 0;

  block(node: Node): string {
    let out = "";
    for (let c = node.firstChild; c; c = c.nextSibling) out += this.node(c);
    return out;
  }
  private node(n: Node): string {
    if (n.nodeType === Node.TEXT_NODE) return inline(space(n.nodeValue ?? ""));
    if (n.nodeType !== Node.ELEMENT_NODE) return "";
    const el = n as Element;
    const tag = el.localName;
    if (SKIP.has(tag) && !(tag === "svg" && el.getAttribute("role") === "img")) return "";
    if (!visible(el)) return "";
    const name = (el.getAttribute("class") ?? "") + " " + (el.id ?? "");
    if (CHROME.test(name) || el.getAttribute("role") === "navigation") return "";
    if (isMath(el)) {
      const t = tex(el);
      if (t !== null) {
        const display =
          el.getAttribute("display") === "block" ||
          el.classList.contains("katex-display") ||
          el.classList.contains("mwe-math-fallback-image-display") ||
          !!el.querySelector(".mwe-math-fallback-image-display");
        return display ? `\n\n$$\n${t}\n$$\n\n` : `$${t}$`;
      }
    }
    switch (tag) {
      case "h1":
      case "h2":
      case "h3":
      case "h4":
      case "h5":
      case "h6": {
        const text = this.flat(el);
        return text ? `\n\n${"#".repeat(Number(tag[1]))} ${text}\n\n` : "";
      }
      case "p":
        return `\n\n${this.block(el).trim()}\n\n`;
      case "br":
        return "  \n";
      case "hr":
        return "\n\n---\n\n";
      case "strong":
      case "b":
        return this.wrap(el, "**");
      case "em":
      case "i":
        return this.wrap(el, "*");
      case "del":
      case "s":
        return this.wrap(el, "~~");
      case "sub":
      case "sup":
        return `<${tag}>${this.block(el).trim()}</${tag}>`;
      case "code":
        if (el.closest("pre")) return el.textContent ?? "";
        return code(el.textContent ?? "");
      case "kbd":
        return code(el.textContent ?? "");
      case "pre":
        return this.pre(el);
      case "a":
        return this.link(el as HTMLAnchorElement);
      case "img":
        return this.image(el as HTMLImageElement);
      case "picture":
        return this.image(el.querySelector("img"));
      case "ul":
      case "ol":
        return this.list(el);
      case "blockquote": {
        const inner = this.block(el)
          .replace(/\n{3,}/g, "\n\n")
          .trim();
        return "\n\n" + inner.replace(/^/gm, "> ") + "\n\n";
      }
      case "table":
        return this.table(el as HTMLTableElement);
      case "figcaption":
        return `\n\n*${this.flat(el)}*\n\n`;
      case "dl":
        return this.dl(el);
      case "details": {
        const summary = el.querySelector(":scope > summary");
        return (
          (summary ? `\n\n**${this.flat(summary)}**\n\n` : "") +
          [...el.childNodes]
            .filter((c) => c !== summary)
            .map((c) => this.node(c))
            .join("")
        );
      }
      case "div":
      case "section":
      case "article":
      case "main":
      case "header":
      case "figure":
        return "\n\n" + this.block(el) + "\n\n";
      default:
        return this.block(el);
    }
  }
  /** Inline text of an element on one line. */
  private flat(el: Element): string {
    return this.block(el)
      .replace(/\s*\n+\s*/g, " ")
      .trim();
  }
  private wrap(el: Element, mark: string): string {
    const inner = this.block(el);
    const t = inner.trim();
    if (!t) return inner;
    const lead = /^\s/.test(inner) ? " " : "";
    const tail = /\s$/.test(inner) ? " " : "";
    return `${lead}${mark}${t}${mark}${tail}`;
  }
  private link(a: HTMLAnchorElement): string {
    const text = this.block(a)
      .replace(/\s*\n+\s*/g, " ")
      .trim();
    const href = a.getAttribute("href");
    if (!href || /^javascript:/i.test(href)) return text;
    if (!text) return "";
    const url = abs(href);
    if (text === url || text === inline(url)) return `<${url}>`;
    return `[${text}](${url.replace(/[()\s]/g, encodeURIComponent)})`;
  }
  private image(img: HTMLImageElement | null): string {
    if (!img) return "";
    const src = img.currentSrc || img.getAttribute("src") || "";
    if (!src || src.startsWith("data:")) return img.alt ? inline(img.alt) : "";
    const alt = space(img.alt || "").trim();
    return `![${inline(alt)}](${abs(src).replace(/[()\s]/g, encodeURIComponent)})`;
  }
  private pre(el: Element): string {
    const text = (el as HTMLElement).innerText ?? el.textContent ?? "";
    const cls =
      (el.querySelector("code")?.className ?? "") +
      " " +
      el.className +
      " " +
      (el.parentElement?.className ?? "");
    const lang = /(?:language|lang|highlight-source|highlight)-([\w+#-]+)/i.exec(cls)?.[1] ?? "";
    const fence = /```/.test(text) ? "~~~~" : "```";
    return `\n\n${fence}${lang}\n${text.replace(/\n$/, "")}\n${fence}\n\n`;
  }
  private list(el: Element): string {
    const ordered = el.localName === "ol";
    let n = Number(el.getAttribute("start") ?? 1) || 1;
    // A list inside an item is indented by the item's own continuation lines.
    this.listDepth++;
    const pad = "";
    let out = "\n";
    for (const li of el.children) {
      if (li.localName !== "li" || !visible(li)) continue;
      const mark = ordered ? `${n++}. ` : "- ";
      const body = this.block(li)
        .replace(/^[ \t]+$/gm, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim()
        .replace(/\n/g, "\n" + pad + " ".repeat(mark.length));
      out += `${pad}${mark}${body}\n`;
    }
    this.listDepth--;
    return this.listDepth ? out : out + "\n";
  }
  private table(t: HTMLTableElement): string {
    const rows = [...t.rows].filter((r) => visible(r));
    if (!rows.length) return "";
    const cells = rows.map((r) =>
      [...r.cells].map((c) =>
        this.block(c)
          .replace(/\s*\n+\s*/g, " ")
          .trim()
          .replace(/\|/g, "\\|"),
      ),
    );
    const width = Math.max(...cells.map((r) => r.length));
    const line = (r: string[]) =>
      "| " + Array.from({ length: width }, (_, i) => r[i] ?? "").join(" | ") + " |";
    const caption = t.caption ? `*${this.flat(t.caption)}*\n\n` : "";
    return (
      "\n\n" +
      caption +
      [line(cells[0]), "|" + " --- |".repeat(width), ...cells.slice(1).map(line)].join("\n") +
      "\n\n"
    );
  }
  private dl(el: Element): string {
    let out = "\n\n";
    for (const c of el.children) {
      if (c.localName === "dt") out += `**${this.flat(c)}**\n`;
      else if (c.localName === "dd") out += `: ${this.flat(c)}\n\n`;
    }
    return out;
  }
}
function code(text: string): string {
  const t = space(text);
  const ticks = /`/.test(t) ? "``" : "`";
  return t.trim() ? `${ticks}${t}${ticks}` : "";
}
