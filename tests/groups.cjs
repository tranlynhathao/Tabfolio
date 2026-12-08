// Acceptance test for browser tab groups: a saved workspace records its groups (name, colour,
// folded state, which tabs), its page shows each group as a head over its tabs and folds it,
// a renamed group is recorded, reopening the workspace rebuilds the groups, and an unsaved
// window's page shows its groups too.
const assert = require("node:assert/strict");
const path = require("node:path"),
  fs = require("node:fs/promises");
const H = require("./harness.cjs");
const extension = path.resolve(__dirname, "../dist/chromium");

(async () => {
  const server = await H.startServer();
  const profile = await H.profileDir("groups");
  let run;
  try {
    run = await H.launch(profile, extension);
    const { context, worker, base } = run;
    const saved = () =>
      worker.evaluate(async () => (await chrome.storage.local.get("spaces")).spaces || []);
    const space = async (name) => (await saved()).find((s) => s.name === name);
    const url = (h) => server.url(h, "/", "Page " + h);
    const group = (windowId, hosts, props) =>
      worker.evaluate(
        async ({ windowId, hosts, props }) => {
          const tabs = await chrome.tabs.query({ windowId });
          const ids = tabs
            .filter((t) => hosts.some((h) => t.url.includes("//" + h + ".")))
            .map((t) => t.id);
          const id = await chrome.tabs.group({ tabIds: ids, createProperties: { windowId } });
          await chrome.tabGroups.update(id, props);
          return id;
        },
        { windowId, hosts, props },
      );

    // 1. A window with two groups, saved as a workspace.
    const win = await H.openWindow(worker, ["g1", "g2", "g3", "g4"].map(url));
    const ijcai = await group(win, ["g2", "g3"], { title: "IJCAI", color: "red" });
    await group(win, ["g4"], { title: "RSS", color: "cyan" });
    const ui = await H.manager(context, worker, base, win);
    await ui.setViewportSize({ width: 1280, height: 900 });
    await H.saveWindow(ui, "Conf", 4, saved);
    await H.until(async () => (await space("Conf"))?.current.groups?.length === 2, "groups saved");
    let cur = (await space("Conf")).current;
    assert.deepEqual(
      cur.groups.map((g) => [g.title, g.color]),
      [
        ["IJCAI", "red"],
        ["RSS", "cyan"],
      ],
    );
    assert.deepEqual(
      cur.tabs.map((t) => t.group ?? null),
      [null, 0, 0, 1],
    );
    console.log("PASS a saved workspace records its tab groups: names, colours and their tabs");

    // 2. The workspace page shows each group as a head over its tabs, and folds it.
    await ui.bringToFront();
    await ui.getByRole("button", { name: /^Conf/ }).first().click();
    const content = ui.locator("#content");
    const head = (name) => content.locator(".group-head", { hasText: name });
    await head("IJCAI").waitFor();
    assert.match(await head("IJCAI").innerText(), /IJCAI\s*2 tabs/);
    assert.match(await head("RSS").innerText(), /RSS\s*1 tab/);
    assert.equal(await content.locator(".row.in-group").count(), 3);
    await head("IJCAI").click();
    await H.until(
      async () => (await content.locator(".row", { hasText: "Page g2" }).count()) === 0,
      "folded",
    );
    assert.equal(await content.locator(".row", { hasText: "Page g1" }).count(), 1);
    assert.equal(await head("IJCAI").getAttribute("aria-expanded"), "false");
    await head("IJCAI").click();
    await content.locator(".row", { hasText: "Page g2" }).waitFor();
    console.log("PASS the workspace page shows each group over its tabs, and folds it");

    // 3. A group renamed and folded in the browser is recorded.
    await worker.evaluate(
      (id) => chrome.tabGroups.update(id, { title: "IJCAI 2027", collapsed: true }),
      ijcai,
    );
    await H.until(async () => {
      const g = (await space("Conf")).current.groups?.[0];
      return g?.title === "IJCAI 2027" && g.collapsed;
    }, "rename recorded");
    await head("IJCAI 2027").waitFor();
    assert.match(await head("IJCAI 2027").innerText(), /collapsed in the browser/);
    console.log("PASS a group renamed and collapsed in the browser is recorded and shown");

    // 4. Closed and reopened: the window gets its groups back.
    const other = await H.openWindow(worker, [url("x1")]);
    await worker.evaluate((id) => chrome.windows.remove(id), win);
    await H.wait(1700);
    assert.equal((await space("Conf")).current.groups?.length, 2);
    const ui2 = await H.manager(context, worker, base, other);
    await ui2.setViewportSize({ width: 1280, height: 900 });
    await ui2.getByRole("button", { name: /^Conf/ }).first().click();
    await ui2.getByRole("button", { name: "Open workspace" }).click();
    const rebuiltGroups = () =>
      worker.evaluate(async () => {
        const out = {};
        for (const g of await chrome.tabGroups.query({}))
          out[g.title] = [
            g.color,
            g.collapsed,
            (await chrome.tabs.query({ groupId: g.id })).length,
          ];
        return out;
      });
    await H.until(async () => {
      const g = await rebuiltGroups();
      return g["IJCAI 2027"]?.[2] === 2 && g["RSS"]?.[2] === 1;
    }, "groups rebuilt");
    const rebuilt = await rebuiltGroups();
    assert.deepEqual(rebuilt["IJCAI 2027"], ["red", true, 2]);
    assert.deepEqual(rebuilt["RSS"], ["cyan", false, 1]);
    await H.wait(1500);
    cur = (await space("Conf")).current;
    assert.deepEqual(
      cur.tabs.map((t) => t.group ?? null),
      [null, 0, 0, 1],
      "the reopened window records the same groups",
    );
    console.log(
      "PASS reopening the workspace rebuilds its groups: names, colours, folded state and tabs",
    );

    // 5. An unsaved window's page shows its groups.
    const loose = await H.openWindow(worker, ["l1", "l2"].map(url));
    await group(loose, ["l1", "l2"], { title: "Reading", color: "green" });
    await ui2.bringToFront();
    await ui2.locator(".item-window", { hasText: "l1.localhost" }).click();
    await ui2.locator("#content .group-head", { hasText: "Reading" }).waitFor();
    assert.equal(await ui2.locator("#content .row.in-group").count(), 2);
    assert.deepEqual(run.errors, []);
    console.log("PASS an unsaved window's page shows its groups; no UI errors");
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
