// Acceptance test for saving pages as files. A fixture page uses what makes saving hard: style
// sheets from another site without CORS, @import, a web font of another site, rules added by
// script (insertRule), adopted style sheets, open and closed shadow roots, a canvas, typed form
// values, a same-site and a cross-site iframe, an SVG sprite of another file, a 100vh hero and
// content added by script. The HTML file must hold everything: opened with the network cut off it
// shows the same picture as the live page (pixel comparison), has no <script>, and keeps form
// values and frames. The PDF must be one page as wide as the window, with the hero at window
// height (not stretched to the paper), and look like the screen. The agent's save op works too.
const assert = require("node:assert/strict");
const path = require("node:path"),
  fs = require("node:fs/promises"),
  http = require("node:http");
const { execFileSync } = require("node:child_process");
const H = require("./harness.cjs");
const zlib = require("node:zlib");

// A PNG of noise, large enough (several kB) to be shared once in the saved file.
function noisePng(w, h) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  let seed = 7;
  const rows = [];
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(1 + w * 3);
    for (let i = 1; i < row.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      row[i] = seed >>> 24;
    }
    rows.push(row);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
const BIG = noisePng(40, 40);

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAGklEQVR4nGP4z8DwHwkzMDCQK4RLgARDkQ0EAGGhD/HpRx/NAAAAAElFTkSuQmCC",
  "base64",
);
const DARK = "rgb(20, 30, 40)";
const shell = (
  src,
) => `<!doctype html><html><head><title>Shell page</title><style>:root{color-scheme:light dark}
body{margin:0;background:#fff;font:16px sans-serif}@media (prefers-color-scheme: dark){body{background:rgb(10, 10, 10);color:#eee}}
.app{height:100vh;display:flex;flex-direction:column;overflow:hidden}.bar{height:45px;flex:none}iframe{flex:1;border:0;width:100%;display:block}</style></head>
<body><div class="app"><div class="bar">Shell header</div><iframe src="${src}"></iframe></div></body></html>`;
const framedDoc = `<!doctype html><html><head><style>:root{color-scheme:light dark}body{margin:0;background:rgb(250, 250, 250);font:16px sans-serif}
@media (prefers-color-scheme: dark){body{background:${DARK};color:#fff}}.hero{height:100vh}p{height:40px;margin:0}.box{height:100px;background:light-dark(rgb(200, 200, 0),rgb(0, 160, 0))}</style></head>
<body><div class="box">Box</div><div class="hero">Framed hero</div>${Array.from({ length: 200 }, (_, i) => `<p>Framed row ${i + 1}</p>`).join("")}<p>End of the framed document</p></body></html>`;
function fixtures() {
  let port = 0;
  const cdn = () => `http://cdn.localhost:${port}`;
  const site = () => `http://site.localhost:${port}`;
  const files = {
    "site/page": () => ({
      type: "text/html",
      body: `<!doctype html><html lang="en" data-theme="test"><head><meta charset="utf-8"><title>Fixture page</title>
<link rel="stylesheet" href="/main.css"><link rel="stylesheet" href="${cdn()}/cdn.css">
<link rel="preload" href="/never.js" as="script"><style id="dyn"></style>
<style>x-closed:not(:defined){display:none}</style></head><body>
<div class="hero">Hero</div>
<h1 class="title">Fixture page</h1>
<img id="pic" src="${cdn()}/pic.png" width="64" height="64" alt="pic">
<img id="lazy" loading="lazy" src="/lazy.png" width="40" height="40" alt="lazy" style="margin-top:20px">
<p class="dyn">Rule from insertRule</p><p class="adopt">Adopted sheet</p>
<x-open></x-open><x-closed></x-closed>
<canvas id="cv" width="60" height="30"></canvas>
<form><input id="name" value="original"><input id="pw" type="password"><input id="ok" type="checkbox">
<select id="sel"><option>one</option><option>two</option></select><textarea id="ta"></textarea></form>
<svg width="24" height="24"><use href="/sprite.svg#star"></use></svg>
<iframe id="same" src="/child" width="300" height="60"></iframe>
<iframe id="cross" src="${cdn()}/frame" width="300" height="60"></iframe>
<p class="font">Font text</p><p class="nocors">No CORS font</p>
<div class="share1"></div><div class="share2"></div>
<img id="dense" srcset="/big.png 2x" alt="dense">
<a id="jslink" href="javascript:alert(1)">js link</a><a id="jslink2" href=" java&#9;script:alert(2)">js link 2</a>
<object id="plugin" data="/plugin.swf" width="1" height="1"></object>
<iframe id="inline-js" width="1" height="1" src="data:text/html,<script>void 0</script>"></iframe><iframe id="inline-js2" width="1" height="1" src="da&#9;ta:text/html,<b>x</b>"></iframe>
<script>
document.getElementById("dyn").sheet.insertRule(".dyn{color:rgb(1, 2, 3);font-weight:700}");
const s = new CSSStyleSheet(); s.replaceSync(".adopt{border:3px solid rgb(4, 5, 6)}");
document.adoptedStyleSheets = [s];
customElements.define("x-open", class extends HTMLElement { connectedCallback() {
  const r = this.attachShadow({ mode: "open" });
  r.innerHTML = "<style>p{color:rgb(7, 8, 9)}</style><p class=inside>Open shadow text</p>"; } });
customElements.define("x-closed", class extends HTMLElement { connectedCallback() {
  const r = this.attachShadow({ mode: "closed" });
  r.innerHTML = "<p style='height:22px;background:rgb(200, 10, 10)'>Closed shadow text</p>"; } });
const c = document.getElementById("cv").getContext("2d"); c.fillStyle = "rgb(0, 128, 0)"; c.fillRect(0, 0, 60, 30);
const p = document.createElement("p"); p.textContent = "Added by script"; document.body.append(p);
</script></body></html>`,
    }),
    "site/main.css": () => ({
      type: "text/css",
      body: `@import "/extra.css";\nbody{margin:0;font-family:sans-serif}.hero{height:100vh;background:url(/bg.png) repeat;color:#fff;font-size:40px}
.never-used .x{background:url(/unused-bg.png)}.title:hover{color:rgb(9, 9, 9)}.hero::after{content:"";display:block}
.share1{height:12px;background:url(/big.png)}.share2{height:12px;background:url(/big.png) repeat-x}
@media (min-width:1px){.never-used-either{color:red}.title{letter-spacing:0}}`,
    }),
    "site/extra.css": () => ({ type: "text/css", body: ".title{color:rgb(10, 20, 30)}" }),
    "site/bg.png": () => ({ type: "image/png", body: PNG }),
    "site/big.png": () => ({ type: "image/png", body: BIG }),
    "site/unused-bg.png": () => ({ type: "image/png", body: PNG }),
    // Text to read: the readable part, as Markdown, and a selection of it.
    "site/article": () => ({
      type: "text/html",
      body: `<!doctype html><html><head><meta charset="utf-8"><title>Reading test</title></head><body>
<nav class="menu"><a href="/home">Home menu link</a></nav>
<article><h1>Reading test</h1><p>First <b>bold</b> and <a href="/doc?id=1">a link</a> with <code>x = 1</code>.</p>
<h2>List</h2><ul><li>One</li><li>Two<ul><li>Two point one</li></ul></li></ul>
<table><tr><th>Name</th><th>Value</th></tr><tr><td>alpha</td><td>1</td></tr></table>
<pre class="language-python"><code>print("hi")</code></pre>
<p id="formula">Energy <math alttext="E = mc^2"><semantics><mrow><mi>E</mi></mrow><annotation encoding="application/x-tex">E = mc^2</annotation></semantics></math> holds.</p>
<p id="chosen">Only this paragraph is selected.</p>
<p hidden>Hidden text</p><p>Not selected text.</p></article>
<footer class="footer">Footer text</footer></body></html>`,
    }),
    // A page that scrolls inside a box, as chat and mail apps do.
    "site/app": () => ({
      type: "text/html",
      body: `<!doctype html><html><head><title>App page</title><style>html,body{height:100%;margin:0;overflow:hidden;font:16px sans-serif}
.shell{position:fixed;inset:0;display:flex;flex-direction:column}.top{height:50px;background:rgb(30, 30, 60);color:#fff}
.scroller{flex:1;overflow-y:auto;min-height:0}.scroller p{height:40px;margin:0}</style></head><body>
<div class="shell"><div class="top">Header</div><div class="scroller">${Array.from({ length: 80 }, (_, i) => `<p>Message ${i + 1}</p>`).join("")}<p>Last message</p></div></div></body></html>`,
    }),
    // A page longer than 200 inches whose height has a fraction of a pixel, with a box placed by
    // its top alone (its bottom reads in pixels but is auto).
    "site/long": () => ({
      type: "text/html",
      body: `<!doctype html><html><head><title>Long page</title><style>body{margin:0;font:16px sans-serif}
.tag{position:absolute;top:0;left:0;width:400px;background:rgb(220, 0, 0);color:#fff}
.rows{position:relative;padding-top:40px}.rows p{height:40px;margin:0}.end{height:40.4px}</style></head><body>
<div class="tag">Tag</div><div class="rows">${Array.from({ length: 500 }, (_, i) => `<p>Row ${i + 1}</p>`).join("")}<p class="end">End of the long page</p></div></body></html>`,
    }),
    // An app shell as claude.ai shows an artifact: a bar, then a frame of another site that fills
    // the window and scrolls inside, both with a dark look.
    "site/shell": () => ({ type: "text/html", body: shell(`http://127.0.0.1:${port}/doc`) }),
    // The same with a frame of the same site.
    "site/shell2": () => ({ type: "text/html", body: shell("/doc") }),
    "127/doc": () => ({ type: "text/html", body: framedDoc }),
    "site/doc": () => ({ type: "text/html", body: framedDoc }),
    "site/lazy.png": () => ({ type: "image/png", body: PNG }),
    "site/sprite.svg": () => ({
      type: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg"><symbol id="star" viewBox="0 0 24 24"><rect width="24" height="24" fill="rgb(255, 165, 0)"/></symbol></svg>`,
    }),
    "site/child": () => ({
      type: "text/html",
      body: `<!doctype html><style>body{margin:0;background:rgb(220, 230, 240)}</style><p>Child frame text</p>`,
    }),
    "cdn/cdn.css": () => ({
      type: "text/css",
      body: `@font-face{font-family:"Fixture Font";src:url(/font.woff2)}@font-face{font-family:"No Cors";src:url(/nocors.ttf)}.nocors{font-family:"No Cors",monospace}@font-face{font-family:"Fixture Font";src:url(/unused.woff2);unicode-range:U+0400-045F}.font{font-family:"Fixture Font",serif}`,
    }),
    "cdn/pic.png": () => ({ type: "image/png", body: PNG }),
    "cdn/frame": () => ({
      type: "text/html",
      body: `<!doctype html><style>body{margin:0;background:rgb(240, 220, 200)}</style><p>Cross frame text</p>`,
    }),
  };
  const log = [];
  const server = http.createServer(async (req, res) => {
    const host = (req.headers.host || "").split(".")[0];
    const p = new URL(req.url, "http://x").pathname;
    log.push(host + p);
    if (host === "cdn" && (p === "/font.woff2" || p === "/nocors.ttf")) {
      res.writeHead(200, {
        "Content-Type": "font/ttf",
        ...(p === "/font.woff2" ? { "Access-Control-Allow-Origin": "*" } : {}),
      });
      return res.end(await fs.readFile(FONT));
    }
    const f = files[host + p];
    if (!f) {
      res.writeHead(404);
      return res.end();
    }
    const { type, body } = f();
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
    res.end(body);
  });
  return new Promise((r) =>
    server.listen(0, "127.0.0.1", () => {
      port = server.address().port;
      r({ server, log, site, cdn });
    }),
  );
}
// Any WOFF2 font that ships with Playwright's Chromium is not guaranteed: use a system font file
// converted on the fly is too much; a TTF served as woff2 still loads (browsers sniff fonts).
let FONT = "";

// Share of pixels that differ, outside `skip` (a rectangle the reference cannot show).
async function pngDiff(page, a, b, skip = null) {
  return page.evaluate(
    async ([a, b, skip]) => {
      const load = (src) =>
        new Promise((r) => {
          const i = new Image();
          i.onload = () => r(i);
          i.src = "data:image/png;base64," + src;
        });
      const [x, y] = await Promise.all([load(a), load(b)]);
      const w = Math.min(x.width, y.width),
        h = Math.min(x.height, y.height);
      const px = (img) => {
        const c = new OffscreenCanvas(w, h).getContext("2d");
        c.drawImage(img, 0, 0);
        return c.getImageData(0, 0, w, h).data;
      };
      const p = px(x),
        q = px(y);
      let bad = 0;
      for (let i = 0; i < p.length; i += 4) {
        const x0 = (i / 4) % w,
          y0 = Math.floor(i / 4 / w);
        if (
          [skip]
            .flat()
            .some((s) => s && x0 >= s.x && x0 < s.x + s.width && y0 >= s.y && y0 < s.y + s.height)
        )
          continue;
        if (
          Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) >
          30
        )
          bad++;
      }
      return { bad: bad / (w * h), w, h, sizes: [x.width, x.height, y.width, y.height] };
    },
    [a.toString("base64"), b.toString("base64"), skip],
  );
}
async function files(dir) {
  const out = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true, recursive: true }))
    if (e.isFile()) out.push(path.join(e.parentPath ?? e.path, e.name));
  return out;
}

(async () => {
  const fontCandidates = [
    "/System/Library/Fonts/Supplemental/Arial Black.ttf",
    "/System/Library/Fonts/Supplemental/Courier New.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
  ];
  for (const f of fontCandidates)
    if (await fs.stat(f).catch(() => null)) {
      FONT = f;
      break;
    }
  assert.ok(FONT, "a TTF font for the fixture");
  const fx = await fixtures();
  // The released manifest asks for page access when the user first saves; here it is given.
  const ext = await H.profileDir("capture-ext");
  await fs.cp(path.resolve(__dirname, "../dist/chromium"), ext, { recursive: true });
  const manifest = JSON.parse(await fs.readFile(path.join(ext, "manifest.json"), "utf8"));
  manifest.host_permissions = ["<all_urls>"];
  await fs.writeFile(path.join(ext, "manifest.json"), JSON.stringify(manifest));
  const profile = await H.profileDir("capture");
  const downloads = await H.profileDir("capture-downloads");
  let run, viewer;
  try {
    run = await H.launch(profile, ext, { downloads, realWindow: true });
    const { context, worker, base } = run;
    const page = await context.newPage();
    await page.goto(fx.site() + "/page");
    await page.waitForLoadState("networkidle");
    await page.fill("#name", "typed value");
    await page.check("#ok");
    await page.selectOption("#sel", "two");
    await page.fill("#ta", "typed <text> & more");
    await page.locator("#ta").blur();
    await page.evaluate(() => document.fonts.ready);
    const tabId = await worker.evaluate(
      async () => (await chrome.tabs.query({ url: "http://site.localhost/*" }))[0].id,
    );
    const before = await page.screenshot({ fullPage: true, animations: "disabled" });
    // The window's size when the picture was taken: the copy is opened at the same size.
    const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    // Headless Chromium leaves another site's frame blank in a full-page picture of the live
    // page, while the copy shows it: that rectangle is not compared (its text is checked below).
    const crossBox = await page.locator("#cross").evaluate((e) => {
      const r = e.getBoundingClientRect();
      return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height };
    });
    // The noise picture is resampled by the PDF renderer: not compared in the PDF.
    const noiseBox = await page.evaluate(() => {
      const a = document.querySelector(".share1").getBoundingClientRect();
      const b = document.querySelector(".share2").getBoundingClientRect();
      return { x: 0, y: a.top + scrollY, width: innerWidth, height: b.bottom - a.top };
    });
    // Typed after the picture: passwords are not saved, so the copy shows the field empty.
    await page.fill("#pw", "secret-password");
    await page.locator("#pw").blur();

    // Save from the manager page, as its menu does.
    const ui = await context.newPage();
    await ui.goto(base + "workspace.html");
    const t0 = Date.now();
    const saved = await ui.evaluate(
      (tabId) => chrome.runtime.sendMessage({ op: "savePage", tabId, format: "both" }),
      tabId,
    );
    assert.ok(saved.ok, "save: " + saved.error);
    console.log(
      "saved in",
      Date.now() - t0,
      "ms:",
      saved.value.files.map((f) => path.basename(f)),
    );
    const all = await files(downloads);
    const html = all.find((f) => f.endsWith(".html"));
    const pdf = all.find((f) => f.endsWith(".pdf"));
    assert.ok(html && pdf, "both files: " + all.join(", "));
    assert.match(html, /Tabfolio[/\\]\d{4}-\d\d-\d\d \d{4} Fixture page\.html$/);
    assert.equal(saved.value.failed, 0, "every resource fetched: " + saved.value.missing);

    // --- the HTML file
    const text = await fs.readFile(html, "utf8");
    if (process.env.CAPTURE_DEBUG)
      await fs.writeFile(path.join(process.env.CAPTURE_DEBUG, "first-saved.html"), text);
    // Matches on the file without printing all of it when they fail.
    const near = (re) => {
      const i = text.search(re);
      return i < 0 ? "(absent)" : text.slice(Math.max(0, i - 80), i + 160);
    };
    const has = (re, msg) =>
      assert.ok(re.test(text), (msg || String(re)) + " in: " + text.slice(0, 300));
    const lacks = (re, msg) =>
      assert.ok(!re.test(text), (msg || String(re)) + " near: " + near(re));
    lacks(/<script/i, "no scripts");
    lacks(/rel="preload"/, "no preloads");
    lacks(/secret-password/, "passwords are not saved");
    has(/value="typed value"/);
    has(/typed &lt;text&gt; &amp; more<\/textarea>/);
    has(/<option selected(="")?>two/);
    has(/shadowrootmode="open"/);
    has(/shadowrootmode="closed"/);
    has(/Added by script/);
    has(/srcdoc="[^"]*Child frame text/);
    has(/srcdoc="[^"]*Cross frame text/);
    lacks(/unused\.woff2|U\+400-45F|U\+0400-045F/i, "unused font subsets dropped");
    lacks(/nocors\.ttf/, "a font the page could not load is not fetched by the copy");
    has(
      /"No Cors"[^}]*src:\s*url\("?data:font\/woff2,"?\)/,
      "it stays, failing offline as in the page",
    );
    lacks(/src="http:\/\/cdn\.localhost[^"]*pic\.png/, "images inside");
    lacks(/never-used/, "rules that match nothing are left out");
    assert.ok(!fx.log.includes("site/unused-bg.png"), "and their images are not even fetched");
    has(/\.title:hover/, "rules for a state the user brings about are kept");
    has(/\.hero::after/, "rules for pseudo-elements are kept");
    const bigData = BIG.toString("base64").slice(0, 200);
    // Twice in style sheets, once more by an <img>: two copies (attributes cannot share).
    assert.equal(text.split(bigData).length - 1, 2, "an image used twice by CSS is stored once");
    has(/var\(--tf-r\d+\)/);
    lacks(/java\s*script:/i, "no javascript: addresses");
    lacks(/<object/i, "no plug-in content");
    lacks(/<iframe[^>]*\ssrc="\s*d\s*a\s*t\s*a:/, "no inline frame address, however written");
    lacks(/&lt;script&gt;void 0/, "the inline frame's copy has no script");
    has(
      /<a id="jslink" href="#">js link<\/a>/,
      "the link stays a link, with an address that goes nowhere",
    );
    assert.ok(text.length < 2_000_000, "size " + text.length);

    // Open it with every request outside the file refused.
    viewer = await H.chromium.launch();
    const vp = await viewer.newPage({ viewport: size });
    const outside = [];
    await vp.route(/^https?:/, (r) => {
      outside.push(r.request().url());
      return r.abort();
    });
    await vp.goto("file://" + html);
    await vp.evaluate(() => document.fonts.ready);
    const check = await vp.evaluate(() => {
      const css = (sel, prop) => getComputedStyle(document.querySelector(sel))[prop];
      return {
        dyn: css(".dyn", "color"),
        adopt: css(".adopt", "borderTopColor"),
        title: css(".title", "color"),
        open: document.querySelector("x-open").shadowRoot?.textContent,
        closedHeight: document.querySelector("x-closed").getBoundingClientRect().height,
        images: [...document.images].map((i) => i.naturalWidth),
        font:
          document.fonts.check('16px "Fixture Font"') &&
          [...document.fonts].some((f) => f.family.includes("Fixture") && f.status === "loaded"),
        sprite: document.querySelector("use").getAttribute("href"),
        name: document.querySelector("#name").value,
        checked: document.querySelector("#ok").checked,
        hero: document.querySelector(".hero").getBoundingClientRect().height,
        share: getComputedStyle(document.querySelector(".share2")).backgroundImage.slice(0, 21),
        dense: document.querySelector("#dense").getBoundingClientRect().width,
      };
    });
    assert.equal(check.dyn, "rgb(1, 2, 3)", "insertRule rules kept");
    assert.equal(check.adopt, "rgb(4, 5, 6)", "adopted sheets kept");
    assert.equal(check.title, "rgb(10, 20, 30)", "@import inlined");
    assert.match(check.open ?? "", /Open shadow text/);
    assert.ok(check.closedHeight >= 22, "closed shadow root shown");
    assert.ok(
      check.images.every((w) => w > 0),
      "images load offline: " + check.images,
    );
    assert.ok(check.font, "web font of another site inside");
    assert.match(check.sprite, /^#tf-/, "sprite copied in");
    assert.equal(check.name, "typed value");
    assert.equal(check.checked, true);
    assert.equal(check.share, 'url("data:image/png;b', "shared image shown");
    assert.equal(check.dense, 20, "a 2x picture keeps its size");
    assert.deepEqual(outside, [], "nothing fetched from outside the file");
    const after = await vp.screenshot({ fullPage: true, animations: "disabled" });
    // The live page, the copy and the file, for looking at a difference (CI keeps the QA folder).
    const debug = process.env.CAPTURE_DEBUG || process.env.TABFOLIO_QA_DIR;
    if (debug) {
      await fs.mkdir(debug, { recursive: true });
      await fs.writeFile(path.join(debug, "capture-live.png"), before);
      await fs.writeFile(path.join(debug, "capture-copy.png"), after);
      await fs.copyFile(html, path.join(debug, "capture-saved.html"));
    }
    // The noise strip is there for the shared image, not for pixels: moved by one pixel (Chrome
    // on Linux lays a line with a failed font out 1-2 px differently), all of it differs.
    const d = await pngDiff(vp, before, after, [crossBox, noiseBox]);
    console.log("HTML vs live page: different pixels", (d.bad * 100).toFixed(3) + "%", d.sizes);
    assert.ok(d.bad < 0.01, "the saved page looks like the live one");

    // --- the PDF
    const bytes = await fs.readFile(pdf);
    assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
    const raw = bytes.toString("latin1");
    const pages = raw.match(/\/Type\s*\/Page\b/g)?.length ?? 0;
    const box = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(raw);
    assert.ok(box, "a media box");
    const width = Number(box[1]) / 0.75,
      height = Number(box[2]) / 0.75;
    // The live page's full size: the width of the window, the height of its full-page picture.
    const content = [
      await page.evaluate(() => document.documentElement.clientWidth),
      before.readUInt32BE(20),
    ];
    console.log(
      "PDF pages",
      pages,
      "size px",
      Math.round(width),
      Math.round(height),
      "page",
      content,
    );
    assert.equal(pages, 1, "one page");
    assert.ok(Math.abs(width - content[0]) <= 2, "as wide as the window");
    assert.ok(Math.abs(height - content[1]) <= 4, "as tall as the page (hero not stretched)");
    let pdfDiff = null;
    try {
      const out = path.join(downloads, "pdf-render");
      execFileSync("pdftoppm", ["-r", "96", "-png", "-singlefile", pdf, out]);
      const png = await fs.readFile(out + ".png");
      pdfDiff = await pngDiff(vp, before, png, [crossBox, noiseBox]);
      console.log(
        "PDF vs live page: different pixels",
        (pdfDiff.bad * 100).toFixed(3) + "%",
        pdfDiff.sizes,
      );
    } catch (e) {
      console.log("pdftoppm not available, PDF picture not compared:", e.message.split("\n")[0]);
    }
    if (pdfDiff) assert.ok(pdfDiff.bad < 0.01, "the PDF looks like the screen");
    // The page is as it was: nothing held, screen media back.
    const restored = await page.evaluate(() => [
      document.querySelector(".hero").style.cssText,
      matchMedia("screen").matches,
    ]);
    assert.deepEqual(restored, ["", true]);

    // --- the agent's save op, on a group, both files, the tab left in the background
    await worker.evaluate(async (tabId) => {
      const g = await chrome.tabs.group({ tabIds: [tabId] });
      await chrome.tabGroups.update(g, { title: "Papers" });
    }, tabId);
    await ui.bringToFront();
    const r = await worker.evaluate(() =>
      globalThis.TabfolioTest.agentRun({ id: "x", op: "save", group: "Papers", format: "both" }),
    );
    assert.equal(r.saved.length, 1);
    assert.ok(!r.saved[0].error, r.saved[0].error);
    assert.match(r.saved[0].files[0], /Tabfolio[/\\]Papers[/\\].*Fixture page.*\.html$/);
    assert.match(r.saved[0].files[1], /\.pdf$/, "a PDF of a tab in the background too");
    const bgPdf = await fs.readFile(r.saved[0].files[1]);
    assert.equal(bgPdf.subarray(0, 5).toString(), "%PDF-");
    assert.equal(
      await worker.evaluate(async (id) => (await chrome.tabs.get(id)).active, tabId),
      false,
      "the agent left the tab in the background",
    );
    await assert.rejects(
      worker.evaluate(() =>
        globalThis.TabfolioTest.agentRun({ id: "y", op: "save", format: "doc", tabs: [1] }),
      ),
      /format/,
    );
    // --- a picture of the whole page, and the readable text
    await page.bringToFront();
    const pr = await ui.evaluate(
      (tabId) => chrome.runtime.sendMessage({ op: "savePage", tabId, format: "png,md" }),
      tabId,
    );
    assert.ok(pr.ok, "png,md: " + pr.error);
    const [pngFile, mdFile] = [".png", ".md"].map((x) => pr.value.files.find((f) => f.endsWith(x)));
    const shot = await fs.readFile(pngFile);
    const [pw, ph] = [shot.readUInt32BE(16), shot.readUInt32BE(20)];
    console.log("PNG", pw, "x", ph, "page", content);
    assert.equal(pw, content[0], "PNG as wide as the window");
    assert.ok(Math.abs(ph - content[1]) <= 4, "PNG as tall as the page");
    const pngD = await pngDiff(vp, before, shot, crossBox);
    console.log("PNG vs live page: different pixels", (pngD.bad * 100).toFixed(3) + "%");
    assert.ok(pngD.bad < 0.03, "the PNG looks like the screen");
    assert.match(await fs.readFile(mdFile, "utf8"), /^---\ntitle: "Fixture page"/);

    const art = await context.newPage();
    await art.goto(fx.site() + "/article");
    const artId = await worker.evaluate(
      async () => (await chrome.tabs.query({ url: "http://site.localhost/article*" }))[0].id,
    );
    const mr = await worker.evaluate(
      (tabId) => globalThis.TabfolioTest.agentRun({ id: "r", op: "read", tab: tabId }),
      artId,
    );
    const md = mr.markdown;
    for (const want of [
      /^# Reading test$/m,
      /First \*\*bold\*\* and \[a link\]\(http:\/\/site\.localhost:\d+\/doc\?id=1\) with `x = 1`\./,
      /^## List$/m,
      /^- One$/m,
      /^ {2}- Two point one$/m,
      /^\| Name \| Value \|$/m,
      /^\| alpha \| 1 \|$/m,
      /```python\nprint\("hi"\)\n```/,
      /Energy \$E = mc\^2\$ holds\./,
    ])
      assert.match(md, want, "markdown: " + md);
    for (const gone of [/Home menu link/, /Footer text/, /Hidden text/])
      assert.doesNotMatch(md, gone, "left out of the markdown");

    // --- the page's menu: a selection as HTML and Markdown, progress on the button
    await art.evaluate(() => {
      const r = document.createRange();
      r.selectNodeContents(document.querySelector("#chosen"));
      getSelection().removeAllRanges();
      getSelection().addRange(r);
    });
    for (const id of ["tf-sel-html", "tf-sel-md"])
      await worker.evaluate(
        ([id, tabId]) => globalThis.TabfolioTest.menuClick(id, tabId),
        [id, artId],
      );
    const savedList = await worker.evaluate(
      async () => (await chrome.storage.local.get("savedPages")).savedPages,
    );
    const [selMd, selHtml] = savedList;
    assert.ok(selMd.selection && selHtml.selection, "listed as selections");
    const selText = await fs.readFile(selHtml.files[0], "utf8");
    assert.match(selText, /Only this paragraph is selected\./);
    assert.doesNotMatch(selText, /Not selected text|Reading test<\/h1>/, "only the selection");
    const selMdText = await fs.readFile(selMd.files[0], "utf8");
    assert.match(selMdText, /Only this paragraph is selected\./);
    assert.doesNotMatch(selMdText, /Not selected/);
    assert.equal(
      await worker.evaluate((tabId) => chrome.action.getBadgeText({ tabId }), artId),
      "✓",
      "the button says it is done",
    );

    // --- a page that scrolls inside a box: all of it in the PDF and the PNG; A4 pages
    const app = await context.newPage();
    await app.goto(fx.site() + "/app");
    const appId = await worker.evaluate(
      async () => (await chrome.tabs.query({ url: "http://site.localhost/app*" }))[0].id,
    );
    const ar = await worker.evaluate(
      (tabId) =>
        globalThis.TabfolioTest.agentRun({ id: "a", op: "save", tabs: [tabId], format: "pdf,png" }),
      appId,
    );
    assert.ok(!ar.saved[0].error, ar.saved[0].error);
    const [appPdf, appPng] = ar.saved[0].files;
    const appShot = await fs.readFile(appPng);
    console.log("inner-scroll page PNG height", appShot.readUInt32BE(20));
    assert.ok(appShot.readUInt32BE(20) > 3000, "the whole box in the picture");
    try {
      const words = execFileSync("pdftotext", [appPdf, "-"]).toString();
      assert.match(words, /Message 1\b/);
      assert.match(words, /Last message/, "the end of the box in the PDF");
    } catch (e) {
      if (!/ENOENT/.test(e.message)) throw e;
    }
    assert.equal(
      await app.evaluate(() => document.querySelector(".scroller").style.cssText),
      "",
      "the page is put back",
    );
    // --- a page longer than 200 inches: one PDF page with all of it, nothing stretched
    const long = await context.newPage();
    await long.goto(fx.site() + "/long");
    const longId = await worker.evaluate(
      async () => (await chrome.tabs.query({ url: "http://site.localhost/long*" }))[0].id,
    );
    const lr = await worker.evaluate(
      (tabId) =>
        globalThis.TabfolioTest.agentRun({ id: "l", op: "save", tabs: [tabId], format: "pdf" }),
      longId,
    );
    assert.ok(!lr.saved[0].error, lr.saved[0].error);
    const longPdf = lr.saved[0].files[0];
    const lraw = (await fs.readFile(longPdf)).toString("latin1");
    assert.equal(lraw.match(/\/Type\s*\/Page(?![a-zA-Z])/g)?.length, 1, "one page");
    const lbox = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(lraw);
    const longPx = Number(lbox[2]) / 0.75;
    console.log("long page PDF height", longPx);
    assert.ok(Math.abs(longPx - 20081) < 12, "as tall as the page: " + longPx);
    try {
      assert.match(execFileSync("pdftotext", [longPdf, "-"]).toString(), /End of the long page/);
      const out = path.join(downloads, "long-render");
      execFileSync("pdftoppm", ["-r", "9", "-png", "-singlefile", longPdf, out]);
      const red = await vp.evaluate(
        async (src) => {
          const i = new Image();
          await new Promise((r) => ((i.onload = r), (i.src = "data:image/png;base64," + src)));
          const c = new OffscreenCanvas(i.width, i.height).getContext("2d");
          c.drawImage(i, 0, 0);
          const d = c.getImageData(0, 0, i.width, i.height).data;
          let rows = 0;
          for (let y = 0; y < i.height; y++) {
            const k = (y * i.width + 2) * 4;
            if (d[k] > 150 && d[k + 1] < 80) rows++;
          }
          return rows;
        },
        (await fs.readFile(out + ".png")).toString("base64"),
      );
      assert.ok(red > 0 && red < 6, "the box keeps its height: " + red + " rows");
    } catch (e) {
      if (!/ENOENT/.test(e.message)) throw e;
    }
    await long.close();

    // --- an app shell whose frame scrolls inside (claude.ai artifacts), in dark mode: all of the
    // frame in one page, dark as on screen, the page put back afterwards
    for (const [route, kind] of [
      ["/shell", "another site"],
      ["/shell2", "the same site"],
    ]) {
      const sh = await context.newPage();
      await sh.emulateMedia({ colorScheme: "dark" });
      await sh.goto(fx.site() + route);
      await sh.frames()[1].waitForLoadState();
      const shId = await worker.evaluate(
        async (route) =>
          (await chrome.tabs.query({ url: "http://site.localhost/*" })).find(
            (t) => new URL(t.url).pathname === route,
          ).id,
        route,
      );
      const sr = await worker.evaluate(
        (tabId) =>
          globalThis.TabfolioTest.agentRun({ id: "s", op: "save", tabs: [tabId], format: "pdf" }),
        shId,
      );
      assert.ok(!sr.saved[0].error, sr.saved[0].error);
      const shPdf = sr.saved[0].files[0];
      const sraw = (await fs.readFile(shPdf)).toString("latin1");
      assert.equal(sraw.match(/\/Type\s*\/Page(?![a-zA-Z])/g)?.length, 1, kind + ": one page");
      const sbox = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(sraw);
      const shPx = Number(sbox[2]) / 0.75;
      // bar 45 + box 100 + hero at the frame's height on screen (713 - 45) + 201 rows of 40
      console.log(kind, "frame PDF height", shPx);
      assert.ok(
        Math.abs(shPx - (45 + 100 + 668 + 201 * 40)) < 12,
        kind + ": the whole frame, " + shPx,
      );
      try {
        const words = execFileSync("pdftotext", [shPdf, "-"]).toString();
        assert.match(words, /Shell header/);
        assert.match(words, /End of the framed document/, kind + ": the end of the frame");
        const out = path.join(downloads, "shell-render");
        execFileSync("pdftoppm", ["-r", "9", "-png", "-singlefile", shPdf, out]);
        const px = await vp.evaluate(
          async (src) => {
            const i = new Image();
            await new Promise((r) => ((i.onload = r), (i.src = "data:image/png;base64," + src)));
            const c = new OffscreenCanvas(i.width, i.height).getContext("2d");
            c.drawImage(i, 0, 0);
            const at = (y) => [...c.getImageData(i.width - 3, y, 1, 1).data].slice(0, 3);
            // A box of the frame (a background, in its dark colour) and the frame's own colour.
            return [at(Math.round((95 * 9) / 96)), at(Math.floor(i.height / 2))];
          },
          (await fs.readFile(out + ".png")).toString("base64"),
        );
        assert.deepEqual(
          px,
          [
            [0, 160, 0],
            [20, 30, 40],
          ],
          kind + ": dark as on screen, " + px,
        );
      } catch (e) {
        if (!/ENOENT/.test(e.message)) throw e;
      }
      assert.equal(
        await sh.evaluate(() => document.querySelector("iframe").style.cssText),
        "",
        kind + ": the page is put back",
      );
      await sh.close();
    }

    const a4 = await worker.evaluate(
      (tabId) =>
        globalThis.TabfolioTest.agentRun({
          id: "b",
          op: "save",
          tabs: [tabId],
          format: "pdf",
          paper: "a4",
        }),
      artId,
    );
    const a4raw = (await fs.readFile(a4.saved[0].files[0])).toString("latin1");
    const a4box = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(a4raw);
    assert.ok(
      Math.abs(a4box[1] - 595.3) < 1.5 && Math.abs(a4box[2] - 841.9) < 1.5,
      "A4 pages: " + a4box.slice(1),
    );

    // --- Settings list the saved pages; default formats can be chosen
    await ui.bringToFront();
    await ui.reload();
    await ui.click("#settings");
    await ui.waitForSelector("#savedPages li");
    assert.ok((await ui.locator("#savedPages li").count()) >= 4);
    await ui.locator("label:has(#saveFormat-md)").click();
    await H.wait(300);
    assert.deepEqual(
      await worker.evaluate(
        async () => (await chrome.storage.local.get("settings")).settings.saveFormats,
      ),
      ["html", "pdf", "md"],
    );

    assert.deepEqual(run.errors, []);
    console.log("capture: ok");
  } finally {
    await viewer?.close();
    await run?.context.close();
    fx.server.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
