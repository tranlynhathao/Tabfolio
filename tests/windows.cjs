// Acceptance test for the window features: save any window from the sidebar, close a window,
// open a workspace in this window (Workona's switch), duplicate, move tabs between windows and
// workspaces, ⌘/Ctrl-click to open in a new window, and closing an unsaved window.
const assert = require("node:assert/strict");
const path = require("node:path"),
  fs = require("node:fs/promises");
const H = require("./harness.cjs");
const extension = path.resolve(__dirname, "../dist/chromium");
const shot = async (page, name) => {
  if (!process.env.TABFOLIO_QA_DIR) return;
  await page.screenshot({ path: path.join(process.env.TABFOLIO_QA_DIR, name + ".png") });
};

(async () => {
  const server = await H.startServer();
  const profile = await H.profileDir("windows");
  let run;
  try {
    run = await H.launch(profile, extension);
    const { context, worker, base } = run;
    const saved = () =>
      worker.evaluate(async () => (await chrome.storage.local.get("spaces")).spaces || []);
    const space = async (name) => (await saved()).find((s) => s.name === name);
    const windowIds = () =>
      worker.evaluate(async () =>
        (await chrome.windows.getAll({ windowTypes: ["normal"] })).map((w) => w.id),
      );
    const tabsOf = (id) => worker.evaluate((id) => chrome.tabs.query({ windowId: id }), id);
    const anchorTab = async (id) => {
      const all = await worker.evaluate(() => chrome.tabs.query({}));
      return all.find((t) => t.url === base + "workspace.html#" + id);
    };
    const anchorWindow = async (id) => (await anchorTab(id))?.windowId;
    const lazy = (t) => t.url.startsWith(base + "lazy.html#");
    const statusIs = (ui, text) =>
      H.until(async () => (await ui.locator("#status").innerText()) === text, "status: " + text);
    const aUrls = ["a1", "a2", "a3"].map((h) => server.url(h, "/", "Page " + h));
    const bUrls = ["b1", "b2"].map((h) => server.url(h, "/", "Page " + h));

    const winA = await H.openWindow(worker, aUrls);
    const ui = await H.manager(context, worker, base, winA);
    await H.saveWindow(ui, "Alpha", 3, saved);
    const alpha = await space("Alpha");
    const winB = await H.openWindow(worker, bUrls);
    const sideRow = (name) =>
      ui.locator("aside .item-row").filter({ has: ui.getByRole("button", { name }) });

    // 1. Another window is saved from this manager through its sidebar row; its manager tab
    // joins in the background, so the window keeps showing its page.
    const bRow = sideRow(/b1\.localhost \+ 1/);
    await bRow.hover();
    await shot(ui, "window-row");
    await bRow.getByRole("button", { name: "Save as workspace" }).click();
    await ui.locator("#editor h2").getByText("Save as workspace").waitFor();
    await ui.getByLabel("Workspace name").fill("Beta");
    await ui.getByRole("button", { name: "Save workspace" }).click();
    await H.until(async () => (await space("Beta"))?.current.tabs.length === 2, "Beta saved");
    const beta = await space("Beta");
    await H.until(async () => (await anchorWindow(beta.id)) === winB, "Beta bound to its window");
    assert.equal((await anchorTab(beta.id)).active, false);
    assert.equal((await anchorTab(beta.id)).pinned, true);
    console.log("PASS another window is saved from the sidebar; its manager tab joins quietly");

    // 2. The sidebar's close action on an open workspace saves it and closes its window.
    const betaRow = sideRow(/Beta/);
    await betaRow.hover();
    await betaRow.getByRole("button", { name: "Close window" }).click();
    await statusIs(ui, "Closed the window of “Beta”. Its tabs are saved.");
    assert.equal((await windowIds()).includes(winB), false);
    assert.equal((await space("Beta")).current.tabs.length, 2);
    console.log("PASS the sidebar close action saves the workspace and closes its window");

    // 3. Open in this window: Alpha is saved and its tabs close, Beta opens in the same window
    // with only its active page loaded. No window is created.
    const before = (await windowIds()).length;
    await ui.getByRole("button", { name: /Beta/ }).click();
    await ui.getByRole("heading", { name: "Beta" }).waitFor();
    await shot(ui, "open-here");
    server.reset();
    await ui.locator("#openHere").click();
    await H.until(async () => (await anchorWindow(beta.id)) === winA, "Beta in window A");
    await H.until(
      async () => (await tabsOf(winA)).length === 3,
      "window A holds the manager and Beta's two tabs",
    );
    await H.until(
      async () =>
        /^Saved “Alpha”\. Opened 2 tabs in Beta: 1 loaded, 1 pending/.test(
          await ui.locator("#status").innerText(),
        ),
      "switch status",
    );
    await ui.getByRole("heading", { name: "Beta" }).waitFor();
    assert.equal(await anchorWindow(alpha.id), undefined);
    assert.equal((await windowIds()).length, before);
    const aTabs = await tabsOf(winA);
    assert.equal(aTabs.filter(lazy).length, 1);
    assert.equal(
      aTabs.some((t) => aUrls.includes(t.url)),
      false,
    );
    await H.until(() => server.pages().length === 1, "one page requested");
    await H.wait(1700);
    assert.deepEqual(
      server.pages().map((r) => r.host),
      ["b1.localhost"],
    );
    assert.deepEqual(
      (await space("Alpha")).current.tabs.map((t) => t.url),
      aUrls,
    );
    assert.deepEqual(
      (await space("Beta")).current.tabs.map((t) => t.url),
      bUrls,
    );
    await shot(ui, "switched");
    console.log(
      "PASS open in this window: Alpha saved and closed, Beta opened in place, one page requested",
    );

    // 4. A window with unsaved pages cannot be switched: nothing would keep its tabs.
    const winC = await H.openWindow(worker, [server.url("c1", "/", "Page c1")]);
    const uiC = await H.manager(context, worker, base, winC);
    await uiC.getByRole("button", { name: /Alpha/ }).click();
    await uiC.getByRole("heading", { name: "Alpha" }).waitFor();
    assert.equal(await uiC.locator("#openHere").count(), 0);
    await uiC.getByRole("button", { name: "More actions" }).click();
    assert.equal(
      await uiC.getByRole("menuitem", { name: "Open in this window" }).isDisabled(),
      true,
    );
    await uiC.keyboard.press("Escape");
    const refused = await uiC.evaluate(
      (id) => chrome.runtime.sendMessage({ op: "switch", id }),
      alpha.id,
    );
    assert.equal(refused.ok, false);
    assert.match(refused.error, /not saved/);
    assert.equal((await tabsOf(winC)).length, 2);
    console.log("PASS a window with unsaved pages refuses to switch and keeps its tabs");

    // 5. Duplicate from the sidebar menu: a copy placed after the original, with the same tabs.
    const alphaRow = sideRow(/Alpha/);
    await alphaRow.hover();
    await alphaRow.getByRole("button", { name: "Workspace actions" }).click();
    await shot(ui, "sidebar-menu");
    await ui.getByRole("menuitem", { name: "Duplicate" }).click();
    await ui.getByRole("heading", { name: "Alpha copy" }).waitFor();
    await statusIs(ui, "Duplicated as “Alpha copy”.");
    const names = (await saved()).map((s) => s.name);
    assert.deepEqual(names, ["Alpha", "Alpha copy", "Beta"]);
    const copy = await space("Alpha copy");
    assert.notEqual(copy.id, alpha.id);
    assert.deepEqual(
      copy.current.tabs.map((t) => t.url),
      aUrls,
    );
    console.log("PASS duplicate copies the latest layout into a new workspace after the original");

    // 6. Move tabs. A live tab of the open workspace goes into closed Alpha's layout.
    await ui.getByRole("button", { name: /Beta/ }).click();
    await H.until(async () => (await ui.locator("#content .row").count()) === 2, "Beta rows");
    const moveRow = async (n, target) => {
      const row = ui.locator("#content .row").nth(n);
      await row.hover();
      await row.getByRole("button", { name: "Move to…" }).click();
      await shot(ui, "move-" + target.replace(/\W+/g, "-"));
      await ui.getByRole("menuitem", { name: target, exact: true }).click();
    };
    server.reset();
    await moveRow(0, "Alpha");
    await statusIs(ui, "Moved “Page b1” to Alpha.");
    await H.until(async () => (await space("Alpha")).current.tabs.length === 4, "b1 in Alpha");
    assert.equal((await space("Alpha")).current.tabs[3].url, bUrls[0]);
    assert.equal((await space("Alpha")).current.tabs[3].active, false);
    await H.until(
      async () => !(await tabsOf(winA)).some((t) => t.url === bUrls[0]),
      "b1 closed in window A",
    );
    await H.until(async () => (await space("Beta")).current.tabs.length === 1, "Beta recorded");
    await H.wait(500);
    server.reset();
    // A saved tab of closed Alpha goes into open Beta as a pending tab: no page request.
    await ui
      .getByRole("button", { name: /^Alpha/ })
      .first()
      .click();
    await ui.getByRole("heading", { name: "Alpha" }).waitFor();
    await moveRow(1, "Beta");
    await statusIs(ui, "Moved “Page a2” to Beta.");
    await H.until(
      async () =>
        (await space("Alpha")).current.tabs.map((t) => t.url).join() ===
        [aUrls[0], aUrls[2], bUrls[0]].join(),
      "a2 left Alpha",
    );
    await H.until(
      async () => (await space("Beta")).current.tabs.some((t) => t.url === aUrls[1]),
      "a2 recorded in Beta",
    );
    // a2 arrives pending. (b2 loaded when closing b1 made it the selected tab, as designed.)
    const pendingFor = (tabs, url) =>
      tabs.some((t) => lazy(t) && new URLSearchParams(t.url.split("#")[1]).get("u") === url);
    assert.equal(pendingFor(await tabsOf(winA), aUrls[1]), true);
    // A tab goes to a new window, where it is the selected tab and so loads: only that page.
    await ui.getByRole("button", { name: /Beta/ }).click();
    await H.until(async () => (await ui.locator("#content .row").count()) === 2, "Beta rows");
    const known = await windowIds();
    await moveRow(1, "New window");
    await statusIs(ui, "Moved “Page a2” to a new window.");
    await H.until(async () => (await windowIds()).length === known.length + 1, "new window");
    const fresh = (await windowIds()).find((id) => !known.includes(id));
    await H.until(async () => {
      const tabs = await tabsOf(fresh);
      return tabs.length === 1 && tabs[0].url === aUrls[1];
    }, "a2 alone in the new window");
    await H.until(async () => (await space("Beta")).current.tabs.length === 1, "a2 left Beta");
    await H.wait(500);
    assert.deepEqual(
      server.pages().map((r) => r.host),
      ["a2.localhost"],
    );
    console.log(
      "PASS move tabs: live tab into a closed workspace, saved tab into an open one (pending), a tab to a new window",
    );

    // 7. ⌘/Ctrl-click on a closed workspace opens it in a new window.
    const n = (await windowIds()).length;
    await ui.getByRole("button", { name: /Alpha copy/ }).click({ modifiers: ["ControlOrMeta"] });
    await H.until(async () => (await anchorWindow(copy.id)) !== undefined, "copy opened");
    assert.equal((await windowIds()).length, n + 1);
    console.log("PASS ⌘/Ctrl-click opens a closed workspace in a new window");

    // 8. Closing an unsaved window asks first.
    const cRow = sideRow(/c1\.localhost/);
    await cRow.hover();
    await cRow.getByRole("button", { name: "Close window" }).click();
    const dialog = ui.locator("#closeWindow");
    await dialog.waitFor({ state: "visible" });
    assert.match(await dialog.innerText(), /has not saved this window \(1 tab\)/);
    await shot(ui, "close-unsaved");
    await dialog.getByRole("button", { name: "Close window" }).click();
    await statusIs(ui, "Closed the window.");
    assert.equal((await windowIds()).includes(winC), false);
    assert.deepEqual(run.errors, []);
    console.log("PASS closing an unsaved window asks first, then closes it: no UI errors");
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
