// Acceptance test for the control panel: the "All windows" page lists every window with its
// tabs and groups, and controls them from the manager tab: pin, mute, reload, duplicate,
// suspend, group into a new or existing group, recolour, rename, fold in the browser, move a
// group to a new window, close a group, act on tabs picked across windows, new tab, minimize.
const assert = require("node:assert/strict");
const path = require("node:path"),
  fs = require("node:fs/promises");
const H = require("./harness.cjs");
const extension = path.resolve(__dirname, "../dist/chromium");

(async () => {
  const server = await H.startServer();
  const profile = await H.profileDir("control");
  let run;
  try {
    run = await H.launch(profile, extension);
    const { context, worker, base } = run;
    const url = (h) => server.url(h, "/", "Page " + h);
    const tabs = () =>
      worker.evaluate(async () =>
        (await chrome.tabs.query({}))
          .filter((t) => !t.url.startsWith("chrome-extension://"))
          .map((t) => ({
            id: t.id,
            host: new URL(t.url || t.pendingUrl).hostname.split(".")[0],
            windowId: t.windowId,
            pinned: t.pinned,
            muted: !!t.mutedInfo?.muted,
            group: t.groupId,
            discarded: t.discarded,
          })),
      );
    const tab = async (host) => (await tabs()).find((t) => t.host === host);
    const groups = () =>
      worker.evaluate(async () =>
        Promise.all(
          (await chrome.tabGroups.query({})).map(async (g) => ({
            id: g.id,
            title: g.title,
            color: g.color,
            collapsed: g.collapsed,
            windowId: g.windowId,
            n: (await chrome.tabs.query({ groupId: g.id })).length,
          })),
        ),
      );

    const w1 = await H.openWindow(worker, ["a1", "a2", "a3", "a4"].map(url));
    const w2 = await H.openWindow(worker, ["b1", "b2"].map(url));
    const ui = await H.manager(context, worker, base, w1);
    await ui.setViewportSize({ width: 1280, height: 1000 });
    const content = ui.locator("#content");
    const dialog = ui.locator("#ask");
    const row = (host) => content.locator(".row", { hasText: "Page " + host });
    const tabMenu = async (host) => {
      await row(host).hover();
      await row(host).getByRole("button", { name: "More for this tab" }).click();
      return ui.locator(".menu-panel");
    };
    const pick = (host) => row(host).locator("input[type=checkbox]").check();

    // 1. One page holds every window, its tabs and its groups.
    await ui.locator("#allWindows").click();
    await content.locator(".window-block").first().waitFor();
    await H.until(async () => (await content.locator(".window-block").count()) >= 2, "windows");
    for (const h of ["a1", "a4", "b1", "b2"]) assert.equal(await row(h).count(), 1, h);
    assert.match(await ui.locator("#name").innerText(), /All windows/);
    console.log("PASS one page lists every window with its tabs");

    // 2. Tab controls from the page: pin, mute, duplicate, reload; the browser follows.
    await (await tabMenu("b1")).getByRole("menuitem", { name: "Pin" }).click();
    await H.until(async () => (await tab("b1")).pinned, "pinned");
    await (await tabMenu("b2")).getByRole("menuitem", { name: "Mute tab" }).click();
    await H.until(async () => (await tab("b2")).muted, "muted");
    await row("b2").locator("text=muted").waitFor();
    await (await tabMenu("a1")).getByRole("menuitem", { name: "Duplicate tab" }).click();
    await H.until(
      async () => (await tabs()).filter((t) => t.host === "a1").length === 2,
      "duplicated",
    );
    // The copy closes again from its own row's close button.
    await row("a1").nth(1).hover();
    await row("a1").nth(1).getByRole("button", { name: "Close tab" }).click();
    await H.until(async () => (await row("a1").count()) === 1, "copy closed");
    await (await tabMenu("a2")).getByRole("menuitem", { name: "Reload" }).click();
    await ui.locator("#status", { hasText: "Reloaded" }).waitFor();
    console.log("PASS tabs are pinned, muted, duplicated and reloaded from the page");

    // 3. A new group from the page: name and colour asked, the tabs grouped in the browser.
    await (await tabMenu("a3")).getByRole("menuitem", { name: /New group/ }).click();
    await dialog.locator("input").first().fill("Paper");
    await dialog.locator("select").selectOption("purple");
    await dialog.getByRole("button", { name: "New group" }).click();
    await H.until(async () => (await groups()).some((g) => g.title === "Paper"), "group made");
    const paper = (await groups()).find((g) => g.title === "Paper");
    assert.equal(paper.color, "purple");
    assert.equal(paper.windowId, w1);
    await content.locator(".group-head", { hasText: "Paper" }).waitFor();
    // Another tab joins it from its menu.
    await (await tabMenu("a4")).getByRole("menuitem", { name: "Add to “Paper”" }).click();
    await H.until(async () => (await tab("a4")).group === paper.id, "joined");
    console.log("PASS a group is made and joined from the page, as in the browser");

    // 4. Group controls: recolour, rename, fold in the browser.
    const line = content.locator(".group-line", { hasText: "Paper" });
    const groupMenu = async () => {
      await line.hover();
      await line.getByRole("button", { name: /^Group “/ }).click();
      return ui.locator(".menu-panel");
    };
    await (await groupMenu()).getByRole("menuitem", { name: "Orange" }).click();
    await H.until(
      async () => (await groups()).find((g) => g.id === paper.id)?.color === "orange",
      "recoloured",
    );
    await (await groupMenu()).getByRole("menuitem", { name: /Rename group/ }).click();
    await dialog.locator("input").first().fill("Paper v2");
    await dialog.getByRole("button", { name: "Save" }).click();
    await H.until(
      async () => (await groups()).find((g) => g.id === paper.id)?.title === "Paper v2",
      "renamed",
    );
    await content.locator(".group-head", { hasText: "Paper v2" }).waitFor();
    assert.equal(
      (await groups()).find((g) => g.id === paper.id).color,
      "orange",
      "renaming keeps the colour just chosen",
    );
    await (await groupMenu()).getByRole("menuitem", { name: "Collapse in the browser" }).click();
    await H.until(
      async () => (await groups()).find((g) => g.id === paper.id)?.collapsed,
      "collapsed",
    );
    await content.locator(".group-head", { hasText: "collapsed in the browser" }).waitFor();
    console.log("PASS a group is recoloured, renamed and collapsed in the browser from the page");

    // 5. Tabs picked across two windows: moved together into one window.
    await pick("a1");
    await pick("b2");
    const bar = content.locator(".bulk-bar");
    await bar.locator("text=2 tabs selected").or(bar.locator(".bulk-count")).first().waitFor();
    assert.match(await bar.locator(".bulk-count").innerText(), /2 tabs/);
    await bar.getByRole("button", { name: "Move to…" }).click();
    await ui.locator(".menu-panel").getByRole("menuitem", { name: "New window" }).click();
    await H.until(async () => {
      const a = await tab("a1"),
        b = await tab("b2");
      return a.windowId === b.windowId && ![w1, w2].includes(a.windowId);
    }, "moved together");
    await H.until(
      async () => (await content.locator(".bulk-bar").count()) === 0,
      "selection cleared",
    );
    console.log("PASS tabs picked in different windows move together into a new window");

    // 6. Bulk actions on picked tabs: pin both, then suspend one.
    await pick("a2");
    await pick("b1");
    await bar.getByRole("button", { name: "Actions for selected tabs" }).click();
    await ui.locator(".menu-panel").getByRole("menuitem", { name: "Pin" }).click();
    await H.until(async () => (await tab("a2")).pinned && (await tab("b1")).pinned, "both pinned");
    await H.until(async () => (await content.locator(".bulk-bar").count()) === 1, "bar stays");
    await bar.getByRole("button", { name: "Clear" }).click();
    // The manager tab is the selected one of its window, so a2 is in the background.
    await ui.bringToFront();
    // A real tabs.discard crashes the harness browser (see content.cjs, step 12): the page's
    // discard is replaced by a recorder.
    await ui.evaluate(() => {
      globalThis.__discarded = [];
      chrome.tabs.discard = async (id) => {
        globalThis.__discarded.push(id);
        return { id, discarded: true };
      };
    });
    await (await tabMenu("a2")).getByRole("menuitem", { name: /Suspend/ }).click();
    await H.until(
      async () => (await ui.evaluate(() => globalThis.__discarded)).length === 1,
      "suspended",
    );
    assert.deepEqual(await ui.evaluate(() => globalThis.__discarded), [(await tab("a2")).id]);
    console.log("PASS picked tabs are pinned together; a tab is suspended to free memory");

    // 7. The group leaves for a new window as it is, then is closed from the page.
    await (await groupMenu()).getByRole("menuitem", { name: "Move group to new window" }).click();
    await H.until(async () => {
      const g = (await groups()).find((x) => x.title === "Paper v2");
      return g && g.windowId !== w1 && g.n === 2;
    }, "group moved");
    const moved = (await groups()).find((x) => x.title === "Paper v2");
    assert.equal(moved.color, "orange");
    assert.equal(
      (await tabs()).filter((t) => t.windowId === moved.windowId).length,
      2,
      "no blank tab left beside the group",
    );
    // The page shows it in its new window before it is used again.
    await H.until(
      async () =>
        (await content
          .locator(".window-block", {
            has: ui.locator(".group-line", { hasText: "Paper v2" }),
          })
          .locator(".row")
          .count()) === 2 &&
        (await content
          .locator(".window-block", { has: ui.locator(".row", { hasText: "Page a2" }) })
          .locator(".group-line")
          .count()) === 0,
      "page shows the moved group",
    );
    await H.wait(400);
    await (await groupMenu()).getByRole("menuitem", { name: "Close group" }).click();
    await dialog.getByRole("button", { name: "Close group" }).click();
    await H.until(async () => !(await groups()).some((x) => x.title === "Paper v2"), "closed");
    await H.until(async () => !(await tab("a3")) && !(await tab("a4")), "its tabs closed");
    console.log("PASS a group moves to a new window intact, and is closed with its tabs");

    // 8. Window controls: a new tab in another window; minimize it.
    const before = (await tabs()).filter((t) => t.windowId === w2).length;
    const block = content.locator(".window-block", {
      has: ui.locator(".row", { hasText: "Page b1" }),
    });
    await block.getByRole("button", { name: "New tab in this window" }).click();
    await H.until(
      async () =>
        (await worker.evaluate((w) => chrome.tabs.query({ windowId: w }), w2)).length ===
        before + 1,
      "new tab",
    );
    await block.getByRole("button", { name: "Minimize window" }).click();
    await H.until(
      async () => (await worker.evaluate((w) => chrome.windows.get(w), w2)).state === "minimized",
      "minimized",
    );
    assert.deepEqual(run.errors, []);
    console.log("PASS a window gets a new tab and is minimized from the page; no UI errors");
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
