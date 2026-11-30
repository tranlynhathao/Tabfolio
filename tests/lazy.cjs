// Acceptance test for the large-workspace flow: find a page in a closed 50-tab workspace,
// open only that page, restore the rest on demand, and keep saves and window bindings correct.
const assert = require("node:assert/strict");
const path = require("node:path"),
  fs = require("node:fs/promises");
const H = require("./harness.cjs");
const extension = path.resolve(__dirname, "../extension");
const shot = async (page, name, width = 1200) => {
  if (!process.env.TABFOLIO_QA_DIR) return;
  await page.setViewportSize({ width, height: 800 });
  await page.screenshot({
    path: path.join(process.env.TABFOLIO_QA_DIR, name + ".png"),
  });
  if (width !== 1200) await page.setViewportSize({ width: 1200, height: 800 });
};

(async () => {
  const server = await H.startServer();
  const profile = await H.profileDir("lazy");
  let run;
  try {
    run = await H.launch(profile, extension);
    const { context, worker, base } = run;
    const saved = () =>
      worker.evaluate(
        async () => (await chrome.storage.local.get("spaces")).spaces || [],
      );
    const space = async (name) => (await saved()).find((s) => s.name === name);
    const pages = H.sites(server, 50);
    const urls = pages.map((p) => p.url);
    const writingUrls = ["writing-a", "writing-b", "writing-c"].map((h) =>
      server.url(h, "/", "Writing " + h),
    );

    // Two project windows saved through the manager UI.
    const researchWin = await H.openWindow(worker, urls);
    await worker.evaluate(async (id) => {
      const tabs = await chrome.tabs.query({ windowId: id });
      await chrome.tabs.update(tabs[0].id, { pinned: true });
      await chrome.tabs.update(tabs[1].id, { pinned: true });
    }, researchWin);
    let ui = await H.manager(context, worker, base, researchWin);
    await H.saveWindow(ui, "Research", 50, saved);
    const writingWin = await H.openWindow(worker, writingUrls);
    const writingUi = await H.manager(context, worker, base, writingWin);
    await H.saveWindow(writingUi, "Writing", 3, saved);
    const original = (await space("Research")).current.tabs;
    assert.deepEqual(
      original.map((t) => t.url),
      urls,
    );
    assert.deepEqual(
      original.map((t) => t.pinned),
      urls.map((u, i) => i < 2),
    );

    // Close Research. The closing guard keeps the 50-tab layout.
    await worker.evaluate((id) => chrome.windows.remove(id), researchWin);
    await H.wait(1700);
    assert.equal((await space("Research")).current.tabs.length, 50);
    server.reset();

    // Listing and searching saved workspaces makes no request to the 50 pages.
    await writingUi.reload();
    await writingUi.getByRole("button", { name: /Research/ }).waitFor();
    await writingUi.getByRole("button", { name: /Research/ }).click();
    await writingUi.locator("#content .row").nth(49).waitFor();
    assert.match(
      await writingUi.locator("#meta").innerText(),
      /50 tabs · Closed/,
    );
    assert.equal(await writingUi.locator("#content .badge.saved").count(), 50);
    await writingUi.getByRole("button", { name: "Open workspace" }).waitFor();
    await writingUi.keyboard.press("/");
    await writingUi.keyboard.type("article 36");
    const hit = writingUi.locator("#content .row").first();
    await hit.waitFor();
    assert.equal(await writingUi.locator("#content .row").count(), 1);
    assert.match(
      await hit.innerText(),
      /Article 36[\s\S]*news-36\.localhost · Research[\s\S]*Saved/,
    );
    // The domain alone also finds it.
    await writingUi.locator("#search").fill("news-36");
    await H.until(
      async () => (await writingUi.locator("#content .row").count()) === 1,
      "domain search",
    );
    await shot(writingUi, "search");
    await writingUi.locator("#search").fill("article");
    await shot(writingUi, "search-mobile", 390);
    await writingUi.locator("#search").fill("news-36");
    await H.until(
      async () => (await writingUi.locator("#content .row").count()) === 1,
      "domain search again",
    );
    assert.deepEqual(server.pages(), []);
    console.log(
      "PASS list and search 50 saved tabs in a closed workspace: 0 page requests",
    );

    // Opening the result loads that page only; the other 49 wait as placeholders.
    await writingUi.locator("#content .row").first().click();
    const tabsOf = (id) =>
      worker.evaluate((id) => chrome.tabs.query({ windowId: id }), id);
    let research;
    const researchId = (await space("Research")).id;
    await H.until(async () => {
      const all = await worker.evaluate(() => chrome.tabs.query({}));
      const anchor = all.find(
        (t) => t.url === base + "workspace.html#" + researchId,
      );
      if (!anchor) return false;
      research = anchor.windowId;
      return (await tabsOf(research)).length === 51;
    }, "Research window with 50 tabs and its manager");
    await H.until(() => server.pages().length >= 1, "article 36 requested");
    await H.wait(1500);
    assert.deepEqual(
      server.pages().map((r) => r.host),
      ["news-36.localhost"],
    );
    let live = await tabsOf(research);
    const web = live.filter((t) => !t.url.startsWith(base + "workspace.html"));
    assert.equal(web.length, 50);
    assert.equal(
      web.filter((t) => t.url.startsWith(base + "lazy.html#")).length,
      49,
    );
    assert.equal(web[35].url, urls[35]);
    assert.equal(web[35].active, true);
    assert.deepEqual(
      web.map((t) => t.pinned),
      urls.map((u, i) => i < 2),
    );
    // Saves keep the real URLs, order and pins.
    await H.wait(300);
    assert.deepEqual(
      (await space("Research")).current.tabs.map((t) => [t.url, t.pinned]),
      original.map((t) => [t.url, t.pinned]),
    );
    console.log(
      "PASS opening one search result requests 1 of 50 pages; 49 tabs pending, real URLs saved",
    );

    // A second click on the same result switches to the tab without a duplicate or a reload.
    await writingUi.locator("#content .row").first().click();
    await H.until(
      async () =>
        /Switched to the tab/.test(
          await writingUi.locator("#status").innerText(),
        ),
      "second click switches",
    );
    assert.equal((await tabsOf(research)).length, 51);
    await H.wait(500);
    assert.equal(server.pages().length, 1);
    console.log("PASS second click: no duplicate tab, no second request");

    // Selecting a pending tab loads that page, once.
    await worker.evaluate(
      (id) => chrome.tabs.update(id, { active: true }),
      web[4].id,
    );
    await H.until(() => server.pages().length === 2, "pending tab requested");
    await H.wait(800);
    assert.deepEqual(
      server.pages().map((r) => r.host),
      ["news-36.localhost", "notes-05.localhost"],
    );
    await H.until(
      async () =>
        (await worker.evaluate((id) => chrome.tabs.get(id), web[4].id)).url ===
        urls[4],
      "placeholder replaced by the page",
    );
    // The placeholder is replaced in history, so Back does not return to it.
    const historyLength = await context
      .pages()
      .find((p) => p.url() === urls[4])
      .evaluate(() => history.length);
    assert.equal(historyLength, 1);
    console.log(
      "PASS selecting a pending tab requests exactly that page and leaves no placeholder in history",
    );

    // The manager in Research's window shows the three states.
    ui = await H.manager(context, worker, base, research);
    await ui.locator("#content .row").nth(49).waitFor();
    await H.until(
      async () =>
        (await ui.locator("#meta").innerText()).includes("2 open · 48 pending"),
      "live states",
    );
    assert.equal(await ui.locator("#content .badge.open").count(), 2);
    assert.equal(await ui.locator("#content .badge.pending").count(), 48);
    assert.equal(
      await ui.getByRole("button", { name: "Load all now" }).isVisible(),
      true,
    );
    await shot(ui, "states");
    await shot(ui, "states-mobile", 390);

    // Moving tabs between windows: a pending tab moved to Writing is saved there with its real
    // URL and is not loaded; Research drops it; neither workspace receives the other's tabs.
    const moved = web[39];
    await worker.evaluate(
      ({ id, windowId }) => chrome.tabs.move(id, { windowId, index: -1 }),
      { id: moved.id, windowId: writingWin },
    );
    await H.until(
      async () => (await space("Writing")).current.tabs.length === 4,
      "Writing records the moved tab",
    );
    await H.until(
      async () => (await space("Research")).current.tabs.length === 49,
      "Research drops the moved tab",
    );
    assert.deepEqual(
      (await space("Writing")).current.tabs.map((t) => t.url),
      [...writingUrls, urls[39]],
    );
    assert.deepEqual(
      (await space("Research")).current.tabs.map((t) => t.url),
      urls.filter((u, i) => i !== 39),
    );
    assert.equal(server.pages().length, 2);
    console.log(
      "PASS moving a pending tab to another workspace window: saved there with its real URL, unloaded, no cross-assignment",
    );

    // Dragging Research's manager tab out into its own window must not turn that window into Research.
    const anchorId = (await tabsOf(research)).find(
      (t) => t.url === base + "workspace.html#" + researchId,
    ).id;
    const torn = await worker.evaluate(
      (tabId) => chrome.windows.create({ tabId }),
      anchorId,
    );
    await worker.evaluate(
      ({ windowId, url }) => chrome.tabs.create({ windowId, url }),
      { windowId: torn.id, url: server.url("stray", "/", "Stray page") },
    );
    await H.wait(2000);
    assert.equal((await space("Research")).current.tabs.length, 49);
    assert.equal(
      (await worker.evaluate(() => chrome.storage.session.get("paused")))
        .paused[researchId],
      torn.id,
    );
    const tornUi = context
      .pages()
      .find((p) => p.url() === base + "workspace.html#" + researchId);
    await tornUi.locator("#paused").waitFor({ state: "visible" });
    await worker.evaluate(
      ({ tabId, windowId }) => chrome.tabs.move(tabId, { windowId, index: 0 }),
      { tabId: anchorId, windowId: research },
    );
    await H.until(
      async () =>
        (await worker.evaluate(() => chrome.storage.session.get("paused")))
          .paused[researchId] === undefined,
      "manager back home resumes saving",
    );
    assert.equal((await space("Research")).current.tabs.length, 49);
    console.log(
      "PASS dragging the manager tab to another window pauses saving instead of overwriting Research; moving it back resumes",
    );

    // "Load all now" loads the pending pages, each once, and never reloads loaded pages.
    // (Chrome selected a neighbour when the manager left, so that pending tab has loaded itself.)
    const waiting = (await tabsOf(research))
      .filter((t) => t.url.startsWith(base + "lazy.html#"))
      .map(
        (t) =>
          new URL(new URLSearchParams(t.url.split("#")[1]).get("u")).hostname,
      );
    assert(waiting.length >= 45);
    server.reset();
    await ui.bringToFront();
    await ui.getByRole("button", { name: "Load all now" }).click();
    await H.until(
      () => server.pages().length >= waiting.length,
      "load all",
      30000,
    );
    await H.wait(1500);
    assert.deepEqual(
      server
        .pages()
        .map((r) => r.host)
        .sort(),
      waiting.sort(),
    );
    const after = (await tabsOf(research)).filter((t) =>
      t.url.startsWith("http:"),
    );
    assert.equal(after.length, 49);
    console.log(
      "PASS load all now: each pending page requested once, loaded pages not reloaded",
    );

    // Duplicate URLs, pin and selected tab survive a lazy restore; reopening adds nothing.
    const dupUrls = [
      server.url("pinned", "/", "Pinned"),
      server.url("same", "/", "Same page"),
      server.url("same", "/", "Same page"),
      server.url("other", "/", "Other"),
    ];
    const dupWin = await H.openWindow(worker, dupUrls);
    await worker.evaluate(async (id) => {
      const tabs = await chrome.tabs.query({ windowId: id });
      await chrome.tabs.update(tabs[0].id, { pinned: true });
      await chrome.tabs.update(tabs[2].id, { active: true });
    }, dupWin);
    const dupUi = await H.manager(context, worker, base, dupWin);
    await H.saveWindow(dupUi, "Duplicates", 4, saved);
    const dup = await space("Duplicates");
    assert.deepEqual(
      dup.current.tabs.map((t) => [t.url, t.pinned, t.active]),
      dupUrls.map((u, i) => [u, i === 0, i === 2]),
    );
    await worker.evaluate((id) => chrome.windows.remove(id), dupWin);
    await H.wait(1700);
    server.reset();
    await writingUi.bringToFront();
    await writingUi.locator("#search").fill("");
    await writingUi.getByRole("button", { name: /Duplicates/ }).click();
    await writingUi.getByRole("button", { name: "Open workspace" }).click();
    let dupLive;
    await H.until(async () => {
      const all = await worker.evaluate(() => chrome.tabs.query({}));
      const a = all.find((t) => t.url === base + "workspace.html#" + dup.id);
      if (!a) return false;
      dupLive = (await tabsOf(a.windowId)).filter(
        (t) => !t.url.startsWith(base + "workspace"),
      );
      return dupLive.length === 4;
    }, "Duplicates reopened");
    await H.until(
      () => server.pages().length === 1,
      "selected duplicate loaded",
    );
    await H.wait(800);
    assert.deepEqual(
      server.pages().map((r) => r.host),
      ["same.localhost"],
    );
    dupLive = (await tabsOf(dupLive[0].windowId)).filter(
      (t) => !(t.pendingUrl || t.url).startsWith(base + "workspace"),
    );
    assert.deepEqual(
      dupLive.map((t) => [
        t.pinned,
        t.active,
        (t.pendingUrl || t.url).startsWith(base + "lazy.html#"),
      ]),
      [
        [true, false, true],
        [false, false, true],
        [false, true, false],
        [false, false, true],
      ],
    );
    await writingUi.getByRole("button", { name: "Go to window" }).click();
    await H.until(
      async () =>
        /All tabs are already in the window/.test(
          await writingUi.locator("#status").innerText(),
        ),
      "reopen is idempotent",
    );
    assert.equal((await tabsOf(dupLive[0].windowId)).length, 5);
    assert.deepEqual(
      (await space("Duplicates")).current.tabs.map((t) => [
        t.url,
        t.pinned,
        t.active,
      ]),
      dupUrls.map((u, i) => [u, i === 0, i === 2]),
    );
    console.log(
      "PASS duplicate URLs, pinned tab and selected tab kept through a lazy restore; reopening adds nothing",
    );

    // Restarting the browser with pending tabs restores the placeholders, not 50 page loads.
    const dupWindow = dupLive[0].windowId;
    await worker.evaluate((id) => chrome.windows.remove(id), research);
    await H.wait(1700);
    await writingUi.getByRole("button", { name: /Research/ }).click();
    await writingUi.getByRole("button", { name: "Open workspace" }).click();
    await H.until(async () => {
      const all = await worker.evaluate(() => chrome.tabs.query({}));
      const a = all.find(
        (t) => t.url === base + "workspace.html#" + researchId,
      );
      return a && (await tabsOf(a.windowId)).length === 50;
    }, "Research reopened lazily");
    await H.wait(1000);
    const before = JSON.stringify((await saved()).map((s) => s.current.tabs));
    await context.close();
    server.reset();
    run = await H.launch(profile, extension, { restore: true });
    await H.wait(4000);
    const restarted = await run.worker.evaluate(() => chrome.tabs.query({}));
    const pendingAfter = restarted.filter((t) =>
      t.url.startsWith(run.base + "lazy.html#"),
    );
    const requested = new Set(server.pages().map((r) => r.host));
    console.log(
      "INFO after restart: " +
        restarted.length +
        " tabs restored, " +
        pendingAfter.length +
        " still pending, " +
        requested.size +
        " pages requested",
    );
    assert(pendingAfter.length >= 40, "placeholders survive a restart");
    assert(requested.size <= 10, "a restart does not load the pending pages");
    assert.equal(
      JSON.stringify(
        (
          await run.worker.evaluate(
            async () => (await chrome.storage.local.get("spaces")).spaces,
          )
        ).map((s) => s.current.tabs),
      ),
      before,
    );
    assert.deepEqual(run.errors, []);
    console.log(
      "PASS browser restart keeps pending tabs unloaded and the saved layouts unchanged",
    );
    void dupWindow;
  } finally {
    if (run) await run.context.close().catch(() => {});
    await server.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
