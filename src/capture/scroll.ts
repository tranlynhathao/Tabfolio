// Scroll a page to its end and back, so that what loads on scrolling (lazy images, sections that
// appear on view) is there before it is saved. Self-contained: the PDF path sends its source text
// into the page (Function.prototype.toString), so it may use nothing outside its own body.
export async function autoScroll(maxMs = 15000): Promise<void> {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  let root: Element = document.scrollingElement || document.documentElement;
  // A page that scrolls inside a box (chat apps, mail): scroll that box.
  if (root.scrollHeight <= innerHeight + 40) {
    let most = 60;
    for (const el of document.querySelectorAll("body *")) {
      const extra = el.scrollHeight - el.clientHeight;
      if (extra <= most || el.clientHeight < innerHeight * 0.3) continue;
      const oy = getComputedStyle(el).overflowY;
      if (oy === "auto" || oy === "scroll" || oy === "overlay") {
        root = el;
        most = extra;
      }
    }
  }
  const view = root === document.scrollingElement ? innerHeight : root.clientHeight;
  const go = (y: number) =>
    root === document.scrollingElement ? scrollTo(0, y) : root.scrollTo(0, y);
  const start = { x: scrollX, y: scrollY, inner: root.scrollTop };
  const t0 = Date.now();
  let y = 0;
  let lastHeight = 0;
  let still = 0;
  // Pages without lazy content need no pauses: a short look at each screenful is enough.
  const lazy = document.querySelector("img[loading=lazy], [data-src], [data-lazy], [data-srcset]");
  const pause = lazy ? 140 : 60;
  while (Date.now() - t0 < maxMs) {
    y += Math.max(200, Math.round(view * 0.85));
    go(y);
    await sleep(pause);
    const h = root.scrollHeight;
    if (y + view >= h) {
      // At the end: stop once the page stops growing.
      if (h === lastHeight && ++still >= 2) break;
      y = Math.max(0, h - view);
    } else still = 0;
    lastHeight = h;
  }
  const loading = [...document.images].filter(
    (i) => !i.complete && (i.loading !== "lazy" || i.getClientRects().length > 0),
  );
  await Promise.race([
    Promise.all(
      loading.map(
        (i) =>
          new Promise((r) => {
            i.addEventListener("load", r, { once: true });
            i.addEventListener("error", r, { once: true });
          }),
      ),
    ),
    sleep(4000),
  ]);
  scrollTo(start.x, start.y);
  if (root !== document.scrollingElement) root.scrollTo(0, start.inner);
  await sleep(150);
}
