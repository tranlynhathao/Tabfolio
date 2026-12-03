// Acceptance test for automatic backups: the files land in Downloads/Tabfolio backups by
// themselves after a change, hold every workspace and every unsaved window (pending tabs under
// their real URL), are not rewritten when nothing changed, survive the extension's storage being
// wiped, and bring everything back through Import backup.
const assert = require("node:assert/strict");
const path = require("node:path"),
  fs = require("node:fs/promises");
const H = require("./harness.cjs");
const extension = path.resolve(__dirname, "../dist/chromium");

(async () => {
  const server = await H.startServer();
  const profile = await H.profileDir("backup");
  const downloads = await H.profileDir("backup-downloads");
  const dir = path.join(downloads, "Tabfolio backups");
  const file = (name) => path.join(dir, name);
  const readJSON = async (name) => JSON.parse(await fs.readFile(file(name), "utf8"));
  const mtime = async (name) => (await fs.stat(file(name))).mtimeMs;
  let run;
  try {
    run = await H.launch(profile, extension, { downloads });
    const { worker, context, base } = run;
    const url = (h) => server.url(h, "/", "Page " + h);
    const saved = () =>
      worker.evaluate(async () => (await chrome.storage.local.get("spaces")).spaces || []);
    const backup = (force = false) =>
      worker.evaluate((f) => globalThis.TabfolioTest.backup(f), force);

    // Alpha stays open, Beta is saved and closed, and a third window is never saved: one of its
    // tabs is pending (not loaded), so only its placeholder URL is in the browser.
    const alphaWindow = await H.openWindow(worker, [url("a1"), url("a2")]);
    const ui = await H.manager(context, worker, base, alphaWindow);
    await H.saveWindow(ui, "Alpha", 2, saved);
    const betaWindow = await H.openWindow(worker, [url("b1")]);
    await H.saveWindow(await H.manager(context, worker, base, betaWindow), "Beta", 1, saved);
    await worker.evaluate((id) => chrome.windows.remove(id), betaWindow);
    const looseWindow = await H.openWindow(worker, [url("w1")]);
    await worker.evaluate(
      async ({ windowId, lazy, target }) => {
        await chrome.tabs.create({
          windowId,
          active: false,
          url: globalThis.TabfolioModel.lazyURL(lazy, { url: target, title: "Pending page" }),
        });
      },
      { windowId: looseWindow, lazy: base + "lazy.html", target: url("w2") },
    );

    // 1. Nothing is called by hand: the change itself schedules the backup.
    await H.until(
      async () =>
        (await readJSON("Tabfolio-latest.json").catch(() => null))?.windows?.[0]?.tabs.length === 2,
      "automatic backup written",
      90000,
    );
    await H.wait(1500);
    const names = (await fs.readdir(dir)).sort();
    assert.deepEqual(names, [
      "README.txt",
      "Tabfolio-latest.html",
      "Tabfolio-latest.json",
      "daily",
      "hourly",
    ]);
    assert.equal((await fs.readdir(path.join(dir, "hourly"))).length, 1);
    assert.equal((await fs.readdir(path.join(dir, "daily"))).length, 1);
    let latest = await readJSON("Tabfolio-latest.json");
    assert.deepEqual(latest.spaces.map((s) => s.name).sort(), ["Alpha", "Beta"]);
    assert.deepEqual(
      latest.windows[0].tabs.map((t) => t.url),
      [url("w1"), url("w2")],
      "the pending tab is saved under its real URL",
    );
    const html = await fs.readFile(file("Tabfolio-latest.html"), "utf8");
    for (const h of ["a1", "a2", "b1", "w1", "w2"])
      assert.ok(html.includes(url(h).replace(/&/g, "&amp;")), h);
    assert.equal(
      (await worker.evaluate(() => chrome.downloads.search({}))).length,
      0,
      "the backups leave no line in the download list",
    );
    console.log(
      "PASS a change writes the backup by itself: 2 workspaces, the unsaved window with its pending tab, JSON + HTML + hourly + daily + README",
    );

    // 2. Nothing changed: no file is rewritten. A change rewrites the latest files only.
    const firstState = await worker.evaluate(
      async () => (await chrome.storage.local.get("backup")).backup,
    );
    const before = await mtime("Tabfolio-latest.json");
    const again = await backup();
    assert.equal(again.time, firstState.time);
    assert.equal(await mtime("Tabfolio-latest.json"), before);
    const hourly = path.join("hourly", (await fs.readdir(path.join(dir, "hourly")))[0]);
    const hourlyBefore = await mtime(hourly);
    await worker.evaluate(async (windowId) => {
      const tabs = await chrome.tabs.query({ windowId });
      await chrome.tabs.remove(tabs[tabs.length - 1].id);
    }, looseWindow);
    const changed = await backup();
    assert.ok(changed.time > firstState.time);
    latest = await readJSON("Tabfolio-latest.json");
    assert.deepEqual(
      latest.windows[0].tabs.map((t) => t.url),
      [url("w1")],
    );
    if (changed.hour === firstState.hour) assert.equal(await mtime(hourly), hourlyBefore);
    console.log("PASS unchanged: nothing rewritten; a closed tab updates the latest backup only");

    // 3. The extension's storage is lost (as after removing Tabfolio): nothing overwrites the
    // last good backup, and importing it brings back every workspace and the unsaved window.
    await worker.evaluate(() => chrome.storage.local.clear());
    assert.equal(await backup(), null);
    assert.deepEqual((await readJSON("Tabfolio-latest.json")).spaces.map((s) => s.name).sort(), [
      "Alpha",
      "Beta",
    ]);
    await ui.reload();
    await ui.locator("#file").setInputFiles(file("Tabfolio-latest.json"));
    await H.until(async () => (await saved()).length === 3, "restored from the backup");
    const back = await saved();
    const tabsOf = (name) =>
      back.find((s) => s.name.startsWith(name))?.current.tabs.map((t) => t.url);
    assert.deepEqual(tabsOf("Alpha"), [url("a1"), url("a2")]);
    assert.deepEqual(tabsOf("Beta"), [url("b1")]);
    assert.deepEqual(tabsOf("Recovered window 1"), [url("w1")]);
    // Importing the same file again adds nothing.
    await ui.locator("#file").setInputFiles(file("Tabfolio-latest.json"));
    await H.wait(1500);
    assert.equal((await saved()).length, 3);
    console.log(
      "PASS storage wiped: the backup is kept, and importing it restores Alpha, Beta and the unsaved window (once)",
    );

    // 4. Settings: the last backup is shown, "Back up now" writes one, and the switch turns
    // automatic backups off.
    await backup(true);
    await ui.locator("#settings").click();
    await H.until(
      async () =>
        /Last backup: .* 3 workspaces/.test(await ui.locator("#backupStatus").innerText()),
      "backup status shown",
    );
    await ui.locator("#backup").uncheck();
    await H.until(
      () =>
        worker.evaluate(
          async () => (await chrome.storage.local.get("settings")).settings?.backup === false,
        ),
      "setting saved",
    );
    await worker.evaluate(() => chrome.tabs.create({ url: "about:blank", active: false }));
    await worker.evaluate(async (u) => chrome.tabs.create({ url: u, active: false }), url("x1"));
    await H.wait(1000);
    const offTime = (
      await worker.evaluate(async () => (await chrome.storage.local.get("backup")).backup)
    ).time;
    assert.equal(await backup(), null, "switched off: no automatic write");
    await ui.locator("#backupNow").click();
    await H.until(
      async () => /Backup written/.test(await ui.locator("#status").innerText()),
      "back up now",
    );
    const manual = await worker.evaluate(
      async () => (await chrome.storage.local.get("backup")).backup,
    );
    assert.ok(manual.time > offTime);
    assert.deepEqual(run.errors, []);
    console.log(
      "PASS settings show the last backup; Back up now works with the switch off: no UI errors",
    );
  } finally {
    if (run) await run.context.close().catch(() => {});
    await server.close();
    await fs.rm(profile, { recursive: true, force: true });
    await fs.rm(downloads, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
