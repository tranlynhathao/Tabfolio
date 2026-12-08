// Acceptance test for merging and splitting windows: merge every other window into a workspace
// window (an unsaved one and another workspace's, which is saved first and stays in Saved), split
// the window in two with the new window placed beside it, merge one window back from the
// sidebar, and split from a tab through its Move menu. Tabs move without reloading.
const assert = require("node:assert/strict");
const path = require("node:path"),
  fs = require("node:fs/promises");
const H = require("./harness.cjs");
const extension = path.resolve(__dirname, "../dist/chromium");

(async () => {
  const server = await H.startServer();
  const profile = await H.profileDir("merge");
  let run;
  try {
    run = await H.launch(profile, extension);
    const { context, worker, base } = run;
    const saved = () =>
      worker.evaluate(async () => (await chrome.storage.local.get("spaces")).spaces || []);
    const space = async (name) => (await saved()).find((s) => s.name === name);
    const tabsOf = (id) =>
      worker.evaluate((id) => chrome.tabs.query({ windowId: id }).catch(() => []), id);
    const webTabs = async (id) => (await tabsOf(id)).filter((t) => t.url.startsWith("http"));
    const titles = async (id) => (await webTabs(id)).map((t) => t.title).join();
    const alive = (id) =>
      worker.evaluate(
        (id) =>
          chrome.windows.get(id).then(
            () => true,
            () => false,
          ),
        id,
      );
    const url = (h) => server.url(h, "/", "Page " + h);
    const statusIs = (ui, text) =>
      H.until(async () => (await ui.locator("#status").innerText()) === text, "status: " + text);

    const alpha = await H.openWindow(worker, [url("a1"), url("a2")]);
    const ui = await H.manager(context, worker, base, alpha);
    await ui.setViewportSize({ width: 1280, height: 900 });
    await H.saveWindow(ui, "Alpha", 2, saved);
    const loose = await H.openWindow(worker, [url("b1"), url("b2")]);
    await H.until(async () => (await webTabs(loose)).length === 2, "loose window");
    const b1 = (await webTabs(loose))[0].id;
    await worker.evaluate((id) => chrome.tabs.update(id, { pinned: true }), b1);
    const gamma = await H.openWindow(worker, [url("c1")]);
    await H.saveWindow(await H.manager(context, worker, base, gamma), "Gamma", 1, saved);
    await ui.bringToFront();
    await ui
      .getByRole("button", { name: /^Alpha/ })
      .first()
      .click();
    const content = ui.locator("#content");
    const dialog = ui.locator("#ask");
    const requests = () => server.pages().length;
    const before = requests();

    // 1. Merge windows here: the two other windows with pages are ticked; their pages come over as they are.
    await content.getByRole("button", { name: "Tab actions" }).click();
    await ui.getByRole("menuitem", { name: "Merge windows here…" }).click();
    await dialog.getByRole("checkbox").first().waitFor();
    // The windows with pages are ticked; the browser's empty first window is listed, unticked.
    const boxes = await dialog.getByRole("checkbox").all();
    const ticked = [];
    for (const box of boxes) ticked.push(await box.isChecked());
    assert.deepEqual(ticked.filter(Boolean).length, 2);
    assert.equal(boxes.length, 3);
    await dialog.getByRole("button", { name: "Merge", exact: true }).click();
    await statusIs(ui, "Merged 2 windows here: 3 tabs.");
    await H.until(
      async () => !(await alive(loose)) && !(await alive(gamma)),
      "merged windows close",
    );
    await H.until(
      async () => (await titles(alpha)) === "Page b1,Page a1,Page a2,Page b2,Page c1",
      "pages in Alpha's window, pinned first",
    );
    assert.ok((await webTabs(alpha)).find((t) => t.id === b1).pinned, "pinned stays pinned");
    assert.equal(requests(), before, "no page reloaded");
    await H.until(async () => (await space("Alpha")).current.tabs.length === 5, "Alpha records 5");
    const g = await space("Gamma");
    assert.deepEqual(
      g.current.tabs.map((t) => t.url),
      [url("c1")],
    );
    console.log("PASS merge windows here: 3 tabs from 2 windows, no reload, Gamma kept in Saved");

    // 2. Split in two: the second half goes to a new window placed beside this one.
    const ids = async () =>
      (await worker.evaluate(() => chrome.windows.getAll({ windowTypes: ["normal"] }))).map(
        (w) => w.id,
      );
    let known = await ids();
    const newWindows = async () => (await ids()).filter((id) => !known.includes(id));
    // 1000 px is the narrowest window split beside (two 500 px halves, the browser's minimum).
    await worker.evaluate(
      (id) => chrome.windows.update(id, { left: 0, top: 0, width: 1000, height: 600 }),
      alpha,
    );
    const wBefore = await worker.evaluate((id) => chrome.windows.get(id), alpha);
    await content.getByRole("button", { name: "Tab actions" }).click();
    await ui.getByRole("menuitem", { name: "Split window in two" }).click();
    await statusIs(ui, "Split: 2 tabs moved to a new window beside.");
    await H.until(async () => (await newWindows()).length === 1, "a new window");
    const right = (await newWindows())[0];
    assert.equal(await titles(right), "Page b2,Page c1");
    await H.until(async () => (await titles(alpha)) === "Page b1,Page a1,Page a2", "Alpha keeps 3");
    await H.until(async () => (await space("Alpha")).current.tabs.length === 3, "Alpha records 3");
    {
      const [l, r] = await worker.evaluate(
        (ids) => Promise.all(ids.map((id) => chrome.windows.get(id))),
        [alpha, right],
      );
      const half = Math.floor(wBefore.width / 2);
      assert.equal(l.left, wBefore.left);
      // Right of it; the headless screen is only 800 px wide, so the browser pulls the right
      // window back onto it (on a real screen it starts at left + half).
      assert.ok(r.left > l.left && r.left <= wBefore.left + half, "beside: " + r.left);
      assert.ok(Math.abs(l.width - half) <= 16 && Math.abs(r.width - half) <= 16, "halves");
    }
    assert.equal(requests(), before, "no page reloaded");
    console.log("PASS split window in two: 2 tabs to a new window beside, Alpha records 3");

    // 3. Merge one window back from the sidebar's hover action, after a confirmation.
    await ui.bringToFront();
    const item = ui
      .locator(".item-row", { has: ui.locator(".item-window", { hasText: "b2.localhost" }) })
      .first();
    await item.hover();
    await item.getByRole("button", { name: "Merge into this window" }).click();
    await dialog.getByRole("button", { name: "Merge", exact: true }).click();
    await statusIs(ui, "Merged the window here: 2 tabs.");
    await H.until(async () => !(await alive(right)), "window merged back");
    await H.until(async () => (await webTabs(alpha)).length === 5, "5 pages again");
    console.log("PASS merge one window from the sidebar, after asking");

    known = await ids();
    // 4. Split from a tab: it and the tabs after it leave for a new window.
    await ui
      .getByRole("button", { name: /^Alpha/ })
      .first()
      .click();
    const row = content.locator(".row", { hasText: "Page a2" }).first();
    await row.hover();
    await row.getByRole("button", { name: "Move to…" }).click();
    await ui.getByRole("menuitem", { name: "Split window from this tab" }).click();
    await statusIs(ui, "Split: 3 tabs moved to a new window beside.");
    await H.until(async () => (await newWindows()).length === 1, "a new window");
    const third = (await newWindows())[0];
    assert.equal(await titles(third), "Page a2,Page b2,Page c1");
    assert.equal(await titles(alpha), "Page b1,Page a1");
    assert.deepEqual(run.errors, []);
    console.log("PASS split from a tab through Move to…: no UI errors");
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
