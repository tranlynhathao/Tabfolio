// Acceptance test for browser restarts: the workspaces that were open come back in their own
// windows, each with its manager tab, whether or not the browser restores the last session,
// without loading every page and without opening anything twice.
const assert = require("node:assert/strict");
const path = require("node:path"),
  fs = require("node:fs/promises");
const H = require("./harness.cjs");
const extension = path.resolve(__dirname, "../dist/chromium");

(async () => {
  const server = await H.startServer();
  const profile = await H.profileDir("restart");
  let run;
  try {
    run = await H.launch(profile, extension);
    const url = (h) => server.url(h, "/", "Page " + h);
    const saved = () =>
      run.worker.evaluate(async () => (await chrome.storage.local.get("spaces")).spaces || []);
    const lastOpen = () =>
      run.worker.evaluate(async () => (await chrome.storage.local.get("lastOpen")).lastOpen || []);
    // Each workspace's windows, found by their manager tab, and the tabs of each.
    const layout = () =>
      run.worker.evaluate(async (base) => {
        const tabs = await chrome.tabs.query({});
        const spaces = (await chrome.storage.local.get("spaces")).spaces || [];
        return spaces.map((s) => {
          const anchors = tabs.filter(
            (t) => (t.pendingUrl || t.url) === base + "workspace.html#" + s.id,
          );
          const windowId = anchors[0]?.windowId;
          const inWindow = tabs.filter((t) => t.windowId === windowId);
          return {
            name: s.name,
            windowId,
            managersInWindow: inWindow.filter((t) =>
              (t.pendingUrl || t.url).startsWith(base + "workspace.html#"),
            ).length,
            windows: new Set(anchors.map((t) => t.windowId)).size,
            pinnedManager: anchors.length === 1 && anchors[0].pinned,
            pages: inWindow.filter((t) => t !== anchors[0]).length,
            pending: inWindow.filter((t) => (t.pendingUrl || t.url).startsWith(base + "lazy.html#"))
              .length,
          };
        });
      }, run.base);

    // Two workspaces open in two windows, and a third saved but closed.
    for (const [name, hosts] of [
      ["Alpha", ["a1", "a2", "a3"]],
      ["Beta", ["b1", "b2"]],
      ["Gamma", ["g1"]],
    ]) {
      const win = await H.openWindow(run.worker, hosts.map(url));
      const ui = await H.manager(run.context, run.worker, run.base, win);
      await H.saveWindow(ui, name, hosts.length, saved);
      if (name === "Gamma") await run.worker.evaluate((id) => chrome.windows.remove(id), win);
    }
    const ids = Object.fromEntries((await saved()).map((s) => [s.name, s.id]));
    await H.until(
      async () => (await lastOpen()).join() === [ids.Alpha, ids.Beta].sort().join(),
      "open workspaces recorded",
    );
    console.log("PASS the open workspaces are recorded; a closed one is not");

    // 1. Restart with session restore (Brave's "Continue where you left off"): the windows come
    // back with their manager tabs and stay linked; nothing is opened a second time.
    await run.context.close();
    run = await H.launch(profile, extension, { restore: true });
    await H.wait(8000);
    let now = await layout();
    for (const name of ["Alpha", "Beta"]) {
      const x = now.find((s) => s.name === name);
      assert.equal(x.windows, 1, name + " has exactly one window");
      assert.equal(x.pinnedManager, true, name + " has its pinned manager tab");
    }
    assert.equal(now.find((s) => s.name === "Gamma").windows, 0);
    console.log(
      "PASS restart with session restore: each window back with its manager tab, no duplicate",
    );

    // 2. Restart without session restore (Brave set to open the New Tab page): Tabfolio reopens
    // Alpha and Beta itself, pages pending, and leaves Gamma closed.
    await run.context.close();
    server.reset();
    run = await H.launch(profile, extension);
    // Chrome restores pinned tabs even without the session, so both manager tabs first come
    // back together in the startup window; each workspace must end up in a window of its own.
    await H.until(
      async () => {
        const x = await layout();
        const a = x.find((s) => s.name === "Alpha"),
          b = x.find((s) => s.name === "Beta");
        return a.windows === 1 && b.windows === 1 && a.windowId !== b.windowId && a.pages === 3;
      },
      "workspaces reopened in their own windows",
      60000,
    );
    await H.wait(1500);
    now = await layout();
    const alpha = now.find((s) => s.name === "Alpha"),
      beta = now.find((s) => s.name === "Beta");
    assert.equal(alpha.pinnedManager && beta.pinnedManager, true);
    assert.equal(alpha.managersInWindow, 1);
    assert.equal(beta.managersInWindow, 1);
    assert.equal(alpha.pages, 3);
    assert.equal(beta.pages, 2);
    assert.equal(now.find((s) => s.name === "Gamma").windows, 0);
    const requested = new Set(server.pages().map((r) => r.host));
    assert.ok(requested.size <= 2, "only the active page of each window loads: " + [...requested]);
    assert.ok(alpha.pending >= 2 && beta.pending >= 1, "the other pages stay pending");
    console.log(
      "PASS restart without session restore: Alpha and Beta reopen with manager tabs, " +
        requested.size +
        " pages requested, Gamma stays closed",
    );

    // 3. A workspace window closed on purpose is not reopened at the next start.
    const betaWindow = await run.worker.evaluate(
      async (u) => (await chrome.tabs.query({})).find((t) => t.url === u).windowId,
      run.base + "workspace.html#" + ids.Beta,
    );
    await run.worker.evaluate((id) => chrome.windows.remove(id), betaWindow);
    await H.until(async () => (await lastOpen()).join() === ids.Alpha, "Beta forgotten");
    await run.context.close();
    run = await H.launch(profile, extension);
    await H.until(
      async () => (await layout()).find((s) => s.name === "Alpha").windows === 1,
      "Alpha reopened",
      60000,
    );
    await H.wait(3000);
    assert.equal((await layout()).find((s) => s.name === "Beta").windows, 0);
    console.log("PASS a window closed on purpose stays closed after a restart");

    // 4. With the setting off, nothing is reopened.
    await run.worker.evaluate(async () => {
      const { settings } = await chrome.storage.local.get("settings");
      await chrome.storage.local.set({ settings: { ...settings, reopenOnStart: false } });
    });
    await run.context.close();
    run = await H.launch(profile, extension);
    await H.wait(8000);
    // The browser itself may bring back a pinned manager tab; Tabfolio opens no page.
    const open = await run.worker.evaluate(
      async (base) =>
        (await chrome.tabs.query({})).filter((t) => {
          const u = t.pendingUrl || t.url;
          return u.startsWith("http") || u.startsWith(base + "lazy.html");
        }).length,
      run.base,
    );
    assert.equal(open, 0);
    assert.deepEqual(run.errors, []);
    console.log("PASS with the setting off no workspace page is reopened: no UI errors");
  } finally {
    if (run) await run.context.close().catch(() => {});
    await server.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
