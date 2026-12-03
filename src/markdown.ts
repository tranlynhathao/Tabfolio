// A small Markdown reader for notes: headings, lists (with check boxes), quotes, code, rules,
// bold, italic, inline code and links. It returns a tree, never HTML, so the page renders it
// with elements and nothing in a note can run as markup.
export type Inline =
  | { t: "text"; v: string }
  | { t: "b"; c: Inline[] }
  | { t: "i"; c: Inline[] }
  | { t: "code"; v: string }
  | { t: "a"; href: string; c: Inline[] };
export interface Item {
  c: Inline[];
  /** A check box item: true when ticked. */
  check?: boolean;
}
export type Block =
  | { t: "h"; level: 1 | 2 | 3; c: Inline[] }
  | { t: "p"; c: Inline[] }
  | { t: "ul"; items: Item[] }
  | { t: "ol"; items: Item[] }
  | { t: "quote"; c: Inline[] }
  | { t: "pre"; v: string }
  | { t: "hr" };

const safeHref = (url: string) => /^(https?:|mailto:)/i.test(url);

export function inline(text: string): Inline[] {
  const out: Inline[] = [];
  let rest = text;
  const push = (v: string) => {
    if (!v) return;
    const last = out[out.length - 1];
    if (last?.t === "text") last.v += v;
    else out.push({ t: "text", v });
  };
  const rules: [RegExp, (m: RegExpExecArray) => Inline | null][] = [
    [/^`([^`]+)`/, (m) => ({ t: "code", v: m[1] })],
    [/^\*\*(.+?)\*\*/, (m) => ({ t: "b", c: inline(m[1]) })],
    [/^__(.+?)__/, (m) => ({ t: "b", c: inline(m[1]) })],
    [/^\*([^*\s][^*]*?)\*/, (m) => ({ t: "i", c: inline(m[1]) })],
    [/^_([^_\s][^_]*?)_(?![\p{L}\p{N}])/u, (m) => ({ t: "i", c: inline(m[1]) })],
    [
      /^\[([^\]]+)\]\(([^)\s]+)\)/,
      (m) => (safeHref(m[2]) ? { t: "a", href: m[2], c: inline(m[1]) } : null),
    ],
    [
      /^https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]/,
      (m) => ({ t: "a", href: m[0], c: [{ t: "text", v: m[0] }] }),
    ],
  ];
  while (rest) {
    let matched = false;
    for (const [re, make] of rules) {
      const m = re.exec(rest);
      if (!m) continue;
      const node = make(m);
      if (!node) continue;
      out.push(node);
      rest = rest.slice(m[0].length);
      matched = true;
      break;
    }
    if (matched) continue;
    // Plain text up to the next character that may start a mark.
    const next = rest.slice(1).search(/[`*_[h]/);
    const n = next < 0 ? rest.length : next + 1;
    push(rest.slice(0, n));
    rest = rest.slice(n);
  }
  return out;
}

export function markdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ t: "p", c: inline(para.join(" ")) });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^```/.test(line)) {
      flush();
      const code: string[] = [];
      while (++i < lines.length && !/^```/.test(lines[i])) code.push(lines[i]);
      blocks.push({ t: "pre", v: code.join("\n") });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) {
      flush();
      blocks.push({ t: "h", level: h[1].length as 1 | 2 | 3, c: inline(h[2]) });
      continue;
    }
    if (/^(-{3,}|\*{3,})\s*$/.test(line)) {
      flush();
      blocks.push({ t: "hr" });
      continue;
    }
    const q = /^>\s?(.*)$/.exec(line);
    if (q) {
      flush();
      const last = blocks[blocks.length - 1];
      if (last?.t === "quote") last.c.push({ t: "text", v: " " }, ...inline(q[1]));
      else blocks.push({ t: "quote", c: inline(q[1]) });
      continue;
    }
    const li = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/.exec(line);
    if (li) {
      flush();
      const kind = li[1] ? "ul" : "ol";
      const box = /^\[([ xX])\]\s+(.*)$/.exec(li[3]);
      const item: Item = box ? { c: inline(box[2]), check: box[1] !== " " } : { c: inline(li[3]) };
      const last = blocks[blocks.length - 1];
      if (last?.t === kind) last.items.push(item);
      else blocks.push(kind === "ul" ? { t: "ul", items: [item] } : { t: "ol", items: [item] });
      continue;
    }
    para.push(line.trim());
  }
  flush();
  return blocks;
}
/** Tick or untick the n-th check box of a note (counted from 0) in its source text. */
export function toggleCheck(source: string, n: number): string {
  let seen = -1;
  return source.replace(/^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/gm, (all, a, mark, b) => {
    seen++;
    if (seen !== n) return all;
    return a + (mark === " " ? "x" : " ") + b;
  });
}
