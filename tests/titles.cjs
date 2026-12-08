// Acceptance test for page titles: a page that shows its site's generic title ("ChatGPT" for every
// conversation before it loads) keeps its own title in the saved workspace, a workspace saved with
// generic titles gets them back from the browser's history, and the search finds those pages.
const assert = require("node:assert/strict");
const path = require("node:path"),
  fs = require("node:fs/promises");
const H = require("./harness.cjs");
const extension = path.resolve(__dirname, "../dist/chromium");

(async () => {
  const server = await H.startServer();
  const profile = await H.profileDir("titles");
  let run;
  try {
    run = await H.launch(profile, extension);
    const { context, worker, base } = run;
    const saved = () =>
      worker.evaluate(async () => (await chrome.storage.local.get("spaces")).spaces || []);
    const space = async (name) => (await saved()).find((s) => s.name === name);
    const titleOf = async (name, url) =>
      (await space(name))?.current.tabs.find((t) => t.url === url)?.title;
    // "chat.localhost" stands for chatgpt.com: its generic title is "chat".
    const heap = server.url("chat", "/c/1", "Heap exploitation notes"),
      rop = server.url("chat", "/c/2", "Kernel ROP chain"),
      other = server.url("docs", "/", "Docs home"),
      // One chat, two addresses: inside a project and on its own.
      inProject = server.url("chat", "/g/p-7f3a/c/9e1d2c3b4a5f", "Fuzzing plan"),
      alone = server.url("chat", "/c/9e1d2c3b4a5f");

    // 1. A loaded conversation whose tab falls back to the site's title keeps its own.
    const win = await H.openWindow(worker, [heap, other]);
    const ui = await H.manager(context, worker, base, win);
    await H.saveWindow(ui, "AI", 2, saved);
    assert.equal(await titleOf("AI", heap), "Heap exploitation notes");
    const page = context.pages().find((p) => p.url() === heap);
    await page.evaluate(() => (document.title = "chat"));
    await H.until(
      () =>
        worker.evaluate(
          async (url) => (await chrome.tabs.query({})).find((t) => t.url === url)?.title === "chat",
          heap,
        ),
      "the tab shows the generic title",
    );
    await H.wait(1500);
    assert.equal(await titleOf("AI", heap), "Heap exploitation notes");
    console.log(
      "PASS a tab showing its site's generic title keeps the page's own in the workspace",
    );

    // 2. A workspace saved with generic titles (as a Workona import of unloaded tabs): the titles
    //    come back from the browser's history, where the visited conversation left its own.
    const visit = await H.openWindow(worker, [rop, inProject]);
    await worker.evaluate((id) => chrome.windows.remove(id), visit);
    await H.until(
      () =>
        worker.evaluate(
          async (url) =>
            (await chrome.history.search({ text: "chat", startTime: 0 })).some(
              (h) => h.url === url && h.title === "Kernel ROP chain",
            ),
          rop,
        ),
      "visit in the history",
    );
    await worker.evaluate(
      async ({ rop, other, heap, alone }) => {
        const m = globalThis.TabfolioModel;
        const all = (await chrome.storage.local.get("spaces")).spaces;
        const old = m.workspace("Imported", [
          { url: rop, title: "chat", pinned: false, active: true },
          { url: other, title: "Docs home", pinned: false, active: false },
          { url: heap, title: "chat", pinned: false, active: false },
          { url: alone, title: "chat", pinned: false, active: false },
        ]);
        await chrome.storage.local.set({ spaces: [...all, old] });
        const titles = (await chrome.storage.local.get("titles")).titles || {};
        delete titles[rop]; // only the history knows it now
        await chrome.storage.local.set({ titles });
        await globalThis.TabfolioRefreshTitles();
      },
      { rop, other, heap, alone },
    );
    assert.equal(await titleOf("Imported", rop), "Kernel ROP chain");
    assert.equal(await titleOf("Imported", other), "Docs home");
    console.log("PASS a workspace saved with generic titles gets the pages' own from the history");
    assert.equal(await titleOf("Imported", heap), "Heap exploitation notes");
    console.log("PASS a page saved under a generic title takes its own from another workspace");
    assert.equal(await titleOf("Imported", alone), "Fuzzing plan");
    console.log(
      "PASS a chat saved by one address finds its title under the other (project) address",
    );

    // 3. The search finds both conversations by their own titles.
    await ui.bringToFront();
    const box = ui.locator("#search");
    for (const [words, title, where] of [
      ["heap", "Heap exploitation notes", "AI"],
      ["kernel rop", "Kernel ROP chain", "Imported"],
    ]) {
      await box.fill(words);
      // A search result row: the title, then "host · workspace".
      await ui
        .locator("#content .row", { hasText: title })
        .filter({ hasText: "chat.localhost · " + where })
        .first()
        .waitFor({ timeout: 5000 });
    }
    await box.fill("");
    assert.deepEqual(run.errors, []);
    console.log("PASS the search finds the conversations by their own titles; no UI errors");
  } finally {
    if (run) await run.context.close().catch(() => {});
    await server.close();
    // The browser may still be writing its profile for a moment after closing; a failed
    // clean-up must not hide the test's own error.
    await fs
      .rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
      .catch((e) => console.warn("profile left behind:", e.message));
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
