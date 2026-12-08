const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises"),
  path = require("node:path"),
  os = require("node:os"),
  http = require("node:http");
const directory = path.resolve(__dirname, "../dist/chromium");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(f, note) {
  for (let i = 0; i < 200; i++) {
    if (await f()) return;
    await wait(80);
  }
  throw Error("Timed out: " + note);
}
(async () => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "tabfolio-chromium-"));
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(
      "<!doctype html><title>Research note " +
        req.url.replace(/[^0-9]/g, "") +
        "</title><p>Tabfolio local fixture</p>",
    );
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const origin = "http://127.0.0.1:" + server.address().port;
  const errors = [];
  let context, worker;
  async function launch() {
    context = await chromium.launchPersistentContext(profile, {
      executablePath: chromium.executablePath(),
      headless: true,
      viewport: { width: 1200, height: 800 },
      args: [
        "--disable-extensions-except=" + directory,
        "--load-extension=" + directory,
        "--no-first-run",
        "--enable-unsafe-extension-debugging",
        "--lang=en-US",
      ],
    });
    context.on("page", (p) => {
      p.on("pageerror", (e) => errors.push(e.message));
      p.on("console", (m) => {
        if (m.type() === "error" && p.url().includes("workspace.html")) errors.push(m.text());
      });
    });
    worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
  }
  const saved = () =>
    worker.evaluate(async () => (await chrome.storage.local.get("spaces")).spaces || []);
  try {
    await launch();
    const url = worker.url().replace(/background\.js$/, "workspace.html");
    const urls = Array.from({ length: 23 }, (_, i) => origin + "/note/" + (i + 1));
    const page = context.pages()[0];
    await page.goto(urls[0]);
    const id = await worker.evaluate(
      async (u) => (await chrome.tabs.query({})).find((t) => t.url === u).windowId,
      urls[0],
    );
    await worker.evaluate(
      async ({ id, urls }) => {
        for (const url of urls.slice(1))
          await chrome.tabs.create({ windowId: id, url, active: false });
        const first = (await chrome.tabs.query({ windowId: id }))[0];
        await chrome.tabs.update(first.id, { pinned: true });
      },
      { id, urls },
    );
    // Exercise the actual toolbar action inside this disposable Chrome for Testing process.
    const cdp = await context.newCDPSession(page);
    const { targetInfo } = await cdp.send("Target.getTargetInfo");
    const browserSession = await context.browser().newBrowserCDPSession();
    const { targetInfos } = await browserSession.send("Target.getTargets", {
      filter: [{ type: "tab" }],
    });
    const tabTarget = targetInfos.find(
      (t) => t.targetId === targetInfo.parentId || t.url === urls[0],
    );
    if (!tabTarget)
      throw Error(
        "Fixture tab target unavailable: " + JSON.stringify([targetInfo, targetInfos.slice(0, 1)]),
      );
    await browserSession.send("Extensions.triggerAction", {
      id: new URL(url).hostname,
      targetId: tabTarget.targetId,
    });
    await until(() => context.pages().some((p) => p.url() === url), "toolbar opened the manager");
    const ui = context.pages().find((p) => p.url() === url);
    await ui.waitForLoadState();
    assert.equal(ui.url(), url);
    assert.equal(await ui.title(), "Tabfolio");
    // The toolbar button only shows the page; saving is asked for with "Save this window".
    await ui.waitForTimeout(800);
    assert.equal(await ui.locator("#editor").isVisible(), false, "no save dialog by itself");
    await ui.locator("#create").click();
    await ui.locator("#editor").waitFor({ state: "visible" });
    await ui.getByLabel("Workspace name").fill("Test workspace");
    await ui.getByRole("button", { name: "Save workspace" }).click();
    await until(async () => (await saved())[0]?.current.tabs.length === 23, "save 23 tabs");
    await ui.getByRole("heading", { name: "Test workspace" }).waitFor();
    await until(
      async () => (await ui.title()) === "Test workspace · Tabfolio",
      "workspace tab title",
    );
    assert.equal(await ui.locator("#content .row").count(), 23);
    const initial = (await saved())[0];
    assert.deepEqual(
      initial.current.tabs.map((t) => t.url),
      urls,
    );
    assert.equal(initial.current.tabs[0].pinned, true);
    assert.equal(initial.current.tabs.filter((t) => t.active).length, 1);
    if (process.env.TABFOLIO_QA_DIR) {
      await ui.screenshot({
        path: path.join(process.env.TABFOLIO_QA_DIR, "desktop.png"),
      });
      await ui.setViewportSize({ width: 390, height: 780 });
      assert(await ui.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await ui.screenshot({
        path: path.join(process.env.TABFOLIO_QA_DIR, "mobile.png"),
      });
      await ui.setViewportSize({ width: 1200, height: 800 });
    }
    await ui.getByRole("button", { name: "Export backup" }).click();
    const pending = ui.waitForEvent("download");
    await ui.getByRole("button", { name: "JSON", exact: true }).click();
    const exported = await pending;
    const file = await exported.path();
    assert.equal(JSON.parse(await fs.readFile(file, "utf8")).spaces[0].current.tabs.length, 23);
    await ui.locator("#file").setInputFiles(file);
    await until(
      async () => (await ui.locator("#status").innerText()) === "Imported 0 workspaces.",
      "same JSON import is idempotent",
    );
    console.log("PASS capture, order, pin, active tab, JSON download/import and desktop/mobile UI");
    await worker.evaluate(async (id) => {
      const tabs = (await chrome.tabs.query({ windowId: id })).filter((t) =>
        t.url.startsWith("http:"),
      );
      await chrome.tabs.remove(tabs.map((t) => t.id));
    }, id);
    await until(async () => (await saved())[0]?.current.tabs.length === 0, "record empty window");
    await ui.getByRole("button", { name: "View the version with 23 tabs" }).click();
    await ui.getByRole("button", { name: "Add 23 tabs" }).click();
    await until(async () => (await saved())[0]?.current.tabs.length === 23, "restore after zero");
    await ui.getByRole("button", { name: "Tabs", exact: true }).click();
    // Every saved tab is back in the window, so restoring again has nothing to add.
    assert.equal(await ui.locator("#restore").isHidden(), true);
    await ui.getByRole("button", { name: "Load all now" }).click();
    await until(
      async () => /22 loaded/.test(await ui.locator("#status").innerText()),
      "load the pending tabs",
    );
    const actual = await worker.evaluate(
      async (id) =>
        (await chrome.tabs.query({ windowId: id }))
          .map((t) => t.pendingUrl || t.url)
          .filter((u) => u.startsWith("http:")),
      id,
    );
    assert.deepEqual(actual, urls);
    await ui.locator("#content .row").first().click();
    await until(
      async () =>
        (await ui.locator("#status").innerText()) === "Switched to the tab in Test workspace.",
      "idempotent restore response",
    );
    assert.equal(
      (await worker.evaluate((id) => chrome.tabs.query({ windowId: id }), id)).length,
      24,
    );
    console.log("PASS zero-tab snapshot, full restore and second restore without duplicates");
    await ui.locator("#file").setInputFiles({
      name: "sample.html",
      mimeType: "text/html",
      buffer: Buffer.from(
        '<DL><p><DT><H3>Group A</H3><DL><p><DT><A HREF="' +
          origin +
          '/a">A</A></DL><DT><H3>Group B</H3><DL><p><DT><A HREF="' +
          origin +
          '/b">B</A></DL></DL>',
      ),
    });
    await until(async () => (await saved()).length === 3, "import bookmark folders");
    assert.deepEqual(
      (await saved()).slice(1).map((s) => s.name),
      ["Group A", "Group B"],
    );
    await ui.getByRole("button", { name: "Export backup" }).click();
    const htmlDownload = ui.waitForEvent("download");
    await ui.getByRole("button", { name: "HTML", exact: true }).click();
    const bookmarkFile = await (await htmlDownload).path();
    const html = await fs.readFile(bookmarkFile, "utf8");
    assert(html.includes("NETSCAPE-Bookmark-file-1") && html.includes("Group B"));
    // Keep another window alive, closing the complete tracked window must retain its last layout.
    await worker.evaluate(async (id) => {
      await chrome.windows.create({ url: "about:blank" });
      await chrome.windows.remove(id);
    }, id);
    await wait(1700);
    assert.equal((await saved())[0].current.tabs.length, 23);
    await context.close();
    await launch();
    const fresh = await context.newPage();
    await fresh.goto(url);
    await fresh.getByRole("heading", { name: "Test workspace" }).waitFor();
    assert.equal((await saved())[0].current.tabs.length, 23);
    await fresh.getByRole("button", { name: "Open workspace" }).click();
    await until(
      async () =>
        await worker.evaluate(
          async (origin) =>
            (await chrome.tabs.query({}))
              .map((t) => globalThis.TabfolioModel.realURL(t, chrome.runtime.getURL("lazy.html")))
              .filter((u) => u.startsWith(origin + "/note/")).length === 23,
          origin,
        ),
      "restore after browser restart",
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS grouped HTML import/export, closing a tracked window, browser restart, reopened workspace and UI console",
    );
  } finally {
    if (context) await context.close();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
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
