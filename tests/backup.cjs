// Acceptance test for automatic backups: the Tabfolio helper (a native messaging host, installed
// here into the test profile only) writes the files by itself after a change, with no download;
// they hold every workspace and every unsaved window (pending tabs under their real URL), are not
// rewritten when nothing changed, survive the extension's storage being wiped, and bring
// everything back through Import backup. Without the helper nothing is downloaded and the
// settings show how to install it.
const assert = require("node:assert/strict");
const path = require("node:path"),
  fs = require("node:fs/promises");
const { execFileSync } = require("node:child_process");
const H = require("./harness.cjs");
const extension = path.resolve(__dirname, "../dist/chromium");

(async () => {
  const server = await H.startServer();
  const profile = await H.profileDir("backup");
  const helperRoot = await H.profileDir("backup-helper");
  const dir = path.join(helperRoot, "out");
  const hosts = path.join(profile, "NativeMessagingHosts");
  const file = (name) => path.join(dir, name);
  const readJSON = async (name) => JSON.parse(await fs.readFile(file(name), "utf8"));
  const mtime = async (name) => (await fs.stat(file(name))).mtimeMs;
  let run;
  try {
    run = await H.launch(profile, extension);
    const { worker, context, base } = run;
    // The helper, installed with the real installer into the test profile and a temporary home.
    const id = new URL(base).host;
    execFileSync("node", [
      path.resolve(__dirname, "../scripts/helper.mjs"),
      "install",
      "--id",
      id,
      "--hosts-dir",
      hosts,
      "--helper-home",
      path.join(helperRoot, "home"),
      "--dir",
      dir,
    ]);
    const url = (h) => server.url(h, "/", "Page " + h);
    const saved = () =>
      worker.evaluate(async () => (await chrome.storage.local.get("spaces")).spaces || []);
    const statusIs = (text) =>
      H.until(async () => (await ui.locator("#status").innerText()) === text, "status: " + text);
    const backup = (force = false) =>
      worker.evaluate((f) => globalThis.TabfolioTest.backup(f), force);

    // Alpha stays open, Beta is saved and closed, and a third window is never saved: one of its
    // tabs is pending (not loaded), so only its placeholder URL is in the browser.
    const alphaWindow = await H.openWindow(worker, [url("a1"), url("a2")]);
    let ui = await H.manager(context, worker, base, alphaWindow);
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
    // Backups go through the helper, never the downloads API (which only saving a page uses):
    // nothing shows a download or a save dialog.
    assert.deepEqual(
      await worker.evaluate(async () => (await chrome.downloads.search({})).length),
      0,
      "backups make no downloads",
    );
    const first = await worker.evaluate(
      async () => (await chrome.storage.local.get("backup")).backup,
    );
    assert.equal(first.folder, dir);
    console.log(
      "PASS a change writes the backup in the background: 2 workspaces, the unsaved window with its pending tab, JSON + HTML + hourly + daily + README, no download",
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

    // 3. The extension's storage is lost along with the windows (as after losing the browser
    // profile): nothing overwrites the last good backup; the manager page offers it, and
    // restoring it brings back the workspaces and reopens Alpha's window and the unsaved one.
    await worker.evaluate(() => chrome.storage.local.clear());
    assert.equal(await backup(), null);
    assert.deepEqual((await readJSON("Tabfolio-latest.json")).spaces.map((s) => s.name).sort(), [
      "Alpha",
      "Beta",
    ]);
    const fresh = await H.openWindow(worker, ["about:blank"]);
    await worker.evaluate(
      (ids) => Promise.all(ids.map((id) => chrome.windows.remove(id))),
      [alphaWindow, looseWindow],
    );
    server.reset();
    ui = await H.manager(context, worker, base, fresh);
    await ui.setViewportSize({ width: 1280, height: 900 });
    const offer = ui.locator("#ask");
    await offer
      .getByText("2 workspaces and 1 unsaved windows (4 tabs)", { exact: false })
      .waitFor();
    await offer.getByRole("button", { name: "Restore", exact: true }).click();
    await statusIs("Restored 2 workspaces; 2 windows reopened.");
    assert.deepEqual((await saved()).map((s) => s.name).sort(), ["Alpha", "Beta"]);
    const reopened = await worker.evaluate(
      async ({ base, alpha }) => {
        const tabs = await chrome.tabs.query({});
        const real = (t) => {
          const v = t.pendingUrl || t.url;
          return v.startsWith(base + "lazy.html#")
            ? new URLSearchParams(v.slice(base.length + 10)).get("u")
            : v;
        };
        const anchor = tabs.find(
          (t) => (t.pendingUrl || t.url) === base + "workspace.html#" + alpha,
        );
        const w1 = tabs.find((t) => real(t).includes("//w1.localhost"));
        const of = (id) =>
          tabs.filter((t) => t.windowId === id && real(t).startsWith("http")).map(real);
        return { alpha: anchor && of(anchor.windowId), loose: w1 && of(w1.windowId) };
      },
      { base, alpha: (await saved()).find((s) => s.name === "Alpha").id },
    );
    assert.deepEqual(
      reopened.alpha,
      [url("a1"), url("a2")],
      "Alpha's window, with its manager tab",
    );
    assert.deepEqual(reopened.loose, [url("w1")], "the unsaved window");
    assert.ok(server.pages().length <= 2, "only the active pages load");
    console.log(
      "PASS profile lost: the page offers the backup; restoring brings Alpha and Beta back and reopens Alpha's window and the unsaved one",
    );

    // Importing the same file by hand adds the unsaved window as a workspace, and nothing else.
    await ui.locator("#file").setInputFiles(file("Tabfolio-latest.json"));
    await H.until(async () => (await saved()).length === 3, "imported from the backup");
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
    console.log("PASS importing the backup by hand adds the unsaved window as a workspace (once)");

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
    await ui.locator("#backupShow").waitFor();
    assert.ok(await ui.locator("#backupShow").isEnabled());
    assert.equal(await ui.locator("#helperSetup").count(), 0);
    console.log(
      "PASS settings show the last backup and its folder; Back up now works switched off",
    );

    // 5. Without the helper nothing is written and nothing is downloaded; the settings give the
    // command that installs it, with this extension's id.
    await fs.rm(path.join(hosts, "com.tabfolio.backup.json"));
    await ui.locator("#backupNow").click();
    await statusIs("The Tabfolio helper is not installed, so no backup file is written.");
    await ui
      .locator("#helperSetup")
      .getByText("npm run helper -- install --id " + id)
      .waitFor();
    assert.equal(await ui.locator("#backupShow").isEnabled(), false);
    const missing = await worker.evaluate(
      async () => (await chrome.storage.local.get("backup")).backup,
    );
    assert.equal(missing.missing, true);
    assert.equal(missing.time, manual.time, "the last good backup is still the one shown");
    assert.deepEqual(run.errors, []);
    console.log(
      "PASS no helper: no file, no download, and the install command is shown: no UI errors",
    );
  } finally {
    if (run) await run.context.close().catch(() => {});
    await server.close();
    // The browser may still be writing its profile for a moment after closing; a failed
    // clean-up must not hide the test's own error.
    await fs
      .rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
      .catch((e) => console.warn("profile left behind:", e.message));
    await fs.rm(helperRoot, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
