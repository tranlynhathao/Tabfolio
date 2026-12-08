// Acceptance test for dragging tabs from a window's Tabfolio page: selected tabs onto an unsaved
// window in the sidebar, a tab onto a closed workspace, a tab onto the "new window" drop zone that
// appears while dragging, a tab onto another row of the list to reorder it, and a tab from an
// unsaved window's page onto a workspace. Live tabs move without reloading.
const assert = require("node:assert/strict");
const path = require("node:path"),
  fs = require("node:fs/promises");
const H = require("./harness.cjs");
const extension = path.resolve(__dirname, "../dist/chromium");

(async () => {
  const server = await H.startServer();
  const profile = await H.profileDir("drag");
  let run;
  try {
    run = await H.launch(profile, extension);
    const { context, worker, base } = run;
    const saved = () =>
      worker.evaluate(async () => (await chrome.storage.local.get("spaces")).spaces || []);
    const space = async (name) => (await saved()).find((s) => s.name === name);
    const tabsOf = (id) =>
      worker.evaluate((id) => chrome.tabs.query({ windowId: id }).catch(() => []), id);
    const titles = async (id) =>
      (await tabsOf(id))
        .filter((t) => t.url.startsWith("http"))
        .map((t) => t.title)
        .join();
    const windowIds = async () =>
      (await worker.evaluate(() => chrome.windows.getAll({ windowTypes: ["normal"] }))).map(
        (w) => w.id,
      );
    const url = (h) => server.url(h, "/", "Page " + h);

    const gamma = await H.openWindow(worker, [url("g1")]);
    const ui0 = await H.manager(context, worker, base, gamma);
    await H.saveWindow(ui0, "Gamma", 1, saved);
    await worker.evaluate((id) => chrome.windows.remove(id), gamma);
    const loose = await H.openWindow(worker, [url("w1")]);
    const alpha = await H.openWindow(worker, ["a1", "a2", "a3", "a4", "a5"].map(url));
    const ui = await H.manager(context, worker, base, alpha);
    await ui.setViewportSize({ width: 1280, height: 900 });
    await H.saveWindow(ui, "Alpha", 5, saved);
    await ui.bringToFront();
    await ui
      .getByRole("button", { name: /^Alpha/ })
      .first()
      .click();
    const content = ui.locator("#content");
    const row = (title) => content.locator(".row", { hasText: title }).first();
    const requests = () => server.pages().length;
    const before = requests();
    // A real mouse drag: press on the row, move a little (the drag starts and drop targets
    // appear), then move onto the target and release.
    const drag = async (source, target) => {
      await source.hover();
      await ui.mouse.down();
      const box = await source.boundingBox();
      await ui.mouse.move(box.x + 20, box.y + box.height / 2 + 12, { steps: 4 });
      const to = typeof target === "function" ? target() : target;
      await to.waitFor();
      const t = await to.boundingBox();
      await ui.mouse.move(t.x + t.width / 2, t.y + Math.min(t.height / 2, 10), { steps: 8 });
      await ui.mouse.up();
    };

    // 1. Two selected tabs onto an unsaved window in the sidebar.
    await content.getByRole("checkbox", { name: /Page a2/ }).check();
    await content.getByRole("checkbox", { name: /Page a3/ }).check();
    await drag(row("Page a2"), ui.locator(".item-window", { hasText: "w1.localhost" }));
    await H.until(
      async () => (await titles(loose)) === "Page w1,Page a2,Page a3",
      "moved to window",
    );
    await H.until(async () => (await titles(alpha)) === "Page a1,Page a4,Page a5", "left Alpha");
    console.log("PASS two selected tabs dragged onto an unsaved window in the sidebar");

    // 2. A tab onto a closed workspace: it joins its saved layout and leaves the window.
    await drag(row("Page a4"), ui.locator(".item", { hasText: "Gamma" }));
    await H.until(
      async () =>
        (await space("Gamma")).current.tabs.map((t) => t.title).join() === "Page g1,Page a4",
      "Gamma holds a4",
    );
    await H.until(async () => (await titles(alpha)) === "Page a1,Page a5", "a4 left the window");
    console.log("PASS a tab dragged onto a closed workspace joins its saved tabs");

    // 3. Reorder: a5 dropped on a1's row goes before it.
    await drag(row("Page a5"), row("Page a1"));
    await H.until(async () => (await titles(alpha)) === "Page a5,Page a1", "reordered");
    await H.until(
      async () =>
        (await space("Alpha")).current.tabs.map((t) => t.title).join() === "Page a5,Page a1",
      "layout reordered",
    );
    console.log("PASS a tab dropped on another row moves before it, in the window and the layout");

    // 4. The drop zone that appears while dragging opens a new window with the tab.
    const known = await windowIds();
    await drag(row("Page a1"), () => ui.locator("#dropNewWindow"));
    await H.until(async () => (await windowIds()).length === known.length + 1, "new window");
    const fresh = (await windowIds()).find((id) => !known.includes(id));
    assert.equal(await titles(fresh), "Page a1");
    assert.equal(await ui.locator("#dropNewWindow").count(), 0, "the zone goes after the drop");
    console.log("PASS the new-window drop zone appears while dragging and opens one");

    // 5. From an unsaved window's page: a tab onto a workspace.
    await ui.locator(".item-window", { hasText: "w1.localhost" }).click();
    await drag(row("Page w1"), ui.locator(".item", { hasText: "Alpha" }));
    await H.until(async () => (await titles(alpha)) === "Page a5,Page w1", "w1 joined Alpha");
    assert.equal(requests(), before, "no page reloaded");
    assert.deepEqual(run.errors, []);
    console.log(
      "PASS a tab dragged from an unsaved window's page onto a workspace: no reload, no UI errors",
    );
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
