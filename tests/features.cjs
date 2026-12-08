// Acceptance test for the second round of Workona features: the quick panel (move a tab, add a
// task for the page, keep a site awake), the task count on the toolbar button, resources that
// follow their page's title, the loaded-tab limit, recent tabs and browser history in search,
// "Open only", due dates and checklist reset, Markdown notes, dragging a tab onto a workspace
// in the sidebar and the keys on a tab selection.
const assert = require("node:assert/strict");
const path = require("node:path"),
  fs = require("node:fs/promises");
const H = require("./harness.cjs");
const extension = path.resolve(__dirname, "../dist/chromium");

(async () => {
  const server = await H.startServer();
  const profile = await H.profileDir("features");
  let run;
  try {
    run = await H.launch(profile, extension);
    const { context, worker, base } = run;
    const saved = () =>
      worker.evaluate(async () => (await chrome.storage.local.get("spaces")).spaces || []);
    const space = async (name) => (await saved()).find((s) => s.name === name);
    const local = (key) =>
      worker.evaluate(async (k) => (await chrome.storage.local.get(k))[k], key);
    const tabsOf = (id) => worker.evaluate((id) => chrome.tabs.query({ windowId: id }), id);
    const webTabs = async (id) => (await tabsOf(id)).filter((t) => t.url.startsWith("http"));
    const url = (h) => server.url(h, "/", "Page " + h);
    const openQuick = async (tabId, mode = "save") => {
      const p = await context.newPage();
      await p.goto(base + "quick.html?tab=" + tabId + "&mode=" + mode);
      return p;
    };
    // A real tabs.discard crashes the harness browser (see content.cjs): record instead.
    await worker.evaluate(() => {
      globalThis.__discarded = [];
      chrome.tabs.discard = async (id) => {
        globalThis.__discarded.push(id);
        return { id, discarded: true };
      };
    });

    const alphaWin = await H.openWindow(worker, [url("a1"), url("a2"), url("a3")]);
    const ui = await H.manager(context, worker, base, alphaWin);
    await ui.setViewportSize({ width: 1280, height: 900 });
    await H.saveWindow(ui, "Alpha", 3, saved);
    const betaWin = await H.openWindow(worker, [url("b1")]);
    await H.saveWindow(await H.manager(context, worker, base, betaWin), "Beta", 1, saved);
    const content = ui.locator("#content");
    const dialog = ui.locator("#ask");
    const a3 = (await webTabs(alphaWin)).find((t) => t.url === url("a3"));

    // 1. Quick panel: move a tab to another workspace's window, add a task for a page (the
    // toolbar button then counts it on that tab), and keep a site from being suspended.
    let panel = await openQuick(a3.id);
    await panel.locator("#quickSpace").fill("bet");
    await panel.getByRole("button", { name: "Move tab there" }).click();
    await H.until(
      async () => (await webTabs(betaWin)).some((t) => t.id === a3.id),
      "tab moved to Beta's window",
    );
    await H.until(async () => (await space("Beta")).current.tabs.length === 2, "Beta recorded");
    const a2 = (await webTabs(alphaWin)).find((t) => t.url === url("a2"));
    panel = await openQuick(a2.id, "task");
    await panel.locator("#quickTask").fill("Read a2 again");
    await panel.locator("#quickDue").fill("2030-01-02");
    await panel.locator("#quickTask").press("Enter");
    await H.until(async () => (await space("Alpha")).tasks?.length === 1, "task added");
    const task = (await space("Alpha")).tasks[0];
    assert.equal(task.url, url("a2"));
    assert.equal(task.due, "2030-01-02");
    await worker.evaluate((id) => chrome.tabs.update(id, { active: true }), a2.id);
    await H.until(
      async () =>
        (await worker.evaluate((tabId) => chrome.action.getBadgeText({ tabId }), a2.id)) === "1",
      "badge counts the page's task",
    );
    panel = await openQuick(a2.id, "task");
    await panel
      .getByRole("region", { name: "Open tasks for this page" })
      .getByText("Read a2 again")
      .waitFor();
    await panel.getByRole("tab", { name: "Suspend" }).click();
    await panel.locator("#quickNever").click();
    await H.until(
      async () => (await local("settings"))?.neverSuspend?.includes("a2.localhost"),
      "site kept awake",
    );
    console.log(
      "PASS quick panel: move a tab, add a task for the page (badge 1), never suspend a site",
    );

    // 2. A resource named after its page follows the page's new title; unread counters are
    // left out, and a resource renamed by hand keeps its name.
    await worker.evaluate(
      async ({ name, u }) => {
        const { spaces } = await chrome.storage.local.get("spaces");
        spaces.find((s) => s.name === name).resources = [
          {
            id: "sec1",
            title: "Reading",
            items: [
              { id: "r1", url: u.a1, title: "Page a1" },
              { id: "r2", url: u.a1, title: "My name", custom: true },
              { id: "r3", url: u.c1, title: "Page c1" },
            ],
          },
        ];
        await chrome.storage.local.set({ spaces });
      },
      { name: "Alpha", u: { a1: url("a1"), c1: url("c1") } },
    );
    const a1Page = context.pages().find((p) => p.url() === url("a1"));
    await a1Page.evaluate(() => (document.title = "(4) Fresh title"));
    await H.until(
      async () =>
        (await space("Alpha")).resources[0].items.map((r) => r.title).join() ===
        "Fresh title,My name,Page c1",
      "resource renamed",
    );
    console.log("PASS resources follow the page title (counter dropped), hand-named ones stay");

    // 3. Loaded-tab limit: only the least recently used go, never the selected tab, a pinned
    // one or a site kept awake.
    await worker.evaluate(() => (globalThis.__discarded = []));
    await worker.evaluate(async () => {
      const { settings } = await chrome.storage.local.get("settings");
      await chrome.storage.local.set({ settings: { ...settings, suspendLimit: 1 } });
    });
    await worker.evaluate(() => globalThis.TabfolioTest.suspendIdle());
    const discarded = await worker.evaluate(() => globalThis.__discarded);
    const all = await worker.evaluate(() => chrome.tabs.query({}));
    const loaded = all.filter((t) => t.url.startsWith("http"));
    for (const id of discarded) {
      const tab = all.find((t) => t.id === id);
      assert.ok(!tab.active && !tab.pinned && !tab.url.includes("a2.localhost"), tab.url);
    }
    const kept = loaded.filter(
      (t) => t.active || t.pinned || t.url.includes("a2.localhost"),
    ).length;
    assert.equal(discarded.length, loaded.length - Math.max(1, kept), "down to the limit");
    await worker.evaluate(async () => {
      const { settings } = await chrome.storage.local.get("settings");
      await chrome.storage.local.set({ settings: { ...settings, suspendLimit: 0 } });
    });
    console.log(
      "PASS tab limit suspends " + discarded.length + " least recently used tabs, kept ones stay",
    );

    // 4. Search: focused while empty it lists recent tabs (Enter goes to the first); typed, it
    // also finds pages from the browser history, which open in this window.
    await worker.evaluate((id) => chrome.tabs.update(id, { active: true }), a2.id);
    const c1 = await worker.evaluate(
      async ({ windowId, u }) => (await chrome.tabs.create({ windowId, url: u, active: false })).id,
      { windowId: alphaWin, u: url("c1") },
    );
    await H.until(
      async () => (await tabsOf(alphaWin)).find((t) => t.id === c1)?.status === "complete",
      "c1 loaded",
    );
    await worker.evaluate((id) => chrome.tabs.remove(id), c1);
    await ui.bringToFront();
    await worker.evaluate(
      async ({ windowId, u }) => {
        const m = (await chrome.tabs.query({ windowId })).find((t) => t.url.startsWith(u));
        await chrome.tabs.update(m.id, { active: true });
      },
      { windowId: alphaWin, u: base + "workspace.html" },
    );
    await ui.locator("#search").focus();
    await H.until(
      async () => (await ui.locator("#name").innerText()) === "Recent tabs",
      "recent tabs shown",
    );
    await H.until(
      async () => /Page a2/.test(await content.locator(".row").first().getAttribute("aria-label")),
      "the page used last comes first",
    );
    await ui.locator("#search").press("Enter");
    await H.until(
      async () => (await tabsOf(alphaWin)).find((t) => t.id === a2.id)?.active,
      "Enter went to the recent tab",
    );
    await ui.bringToFront();
    await ui.locator("#search").fill("Page c1");
    await content.getByText("Browser history").waitFor();
    await content.locator(".row", { hasText: "Page c1" }).last().click();
    await H.until(
      async () => (await webTabs(alphaWin)).some((t) => t.url === url("c1")),
      "history page opened",
    );
    await ui.locator("#search").fill("");
    await ui.locator("#search").press("Escape");
    console.log("PASS search: recent tabs when empty (Enter switches), browser history results");

    // 5. "Open only" replaces the window's tabs with a section's pages; History keeps the rest.
    await ui
      .getByRole("button", { name: /^Alpha/ })
      .first()
      .click();
    await ui.locator("#resourcesBtn").click();
    await content.getByRole("button", { name: "Section actions" }).click();
    await ui.getByRole("menuitem", { name: "Open only these" }).click();
    await dialog.getByRole("button", { name: "Open only these" }).click();
    // A tab just made can have only a pending address: wait for the window to hold the
    // section's pages, the first loaded and the rest pending in Tabfolio's page.
    const lazyCount = async () =>
      (await tabsOf(alphaWin)).filter((t) =>
        (t.url || t.pendingUrl || "").startsWith(base + "lazy.html"),
      ).length;
    await H.until(
      async () => (await webTabs(alphaWin)).length === 1 && (await lazyCount()) === 2,
      "one loaded page (the first), the others pending",
    );
    const after = (await tabsOf(alphaWin)).filter((t) => !t.url.startsWith(base + "workspace"));
    assert.equal(after.length, 3);
    assert.equal(after.filter((t) => t.url.startsWith(base + "lazy.html")).length, 2);
    await H.until(
      async () =>
        (await space("Alpha")).history.some((v) => v.tabs.some((x) => x.url === url("a2"))),
      "old layout in History",
    );
    console.log(
      "PASS open only: the section's 3 pages replace the tabs, 2 pending, old layout kept",
    );

    // 6. Tasks: due date from the menu (overdue shows), details, and "Mark all incomplete".
    await ui.locator("#tasksBtn").click();
    await content.getByRole("button", { name: "Task actions" }).first().click();
    await ui.getByRole("menuitem", { name: "Change due date" }).click();
    await dialog.getByLabel("Due date").fill("2020-01-01");
    await dialog.getByRole("button", { name: "Save" }).click();
    await content.locator(".chip.due.is-overdue").waitFor();
    await content.getByRole("checkbox", { name: "Mark “Read a2 again” done" }).click();
    await H.until(async () => (await space("Alpha")).tasks[0].done, "done");
    await content.getByRole("button", { name: /Completed/ }).click();
    await content.getByRole("button", { name: "Mark all incomplete" }).click();
    await H.until(async () => !(await space("Alpha")).tasks[0].done, "reset");
    console.log("PASS tasks: overdue date shown in red, mark all incomplete");

    // 7. Notes in Markdown: a note with text opens formatted; ticking a box updates the text.
    await ui.locator("#notesBtn").click();
    await content.getByRole("button", { name: "New note" }).first().click();
    await content
      .getByRole("textbox", { name: "Note", exact: true })
      .fill("# Plan\n- [ ] read **paper**\n- [ ] email");
    await H.until(
      async () => (await space("Alpha")).notes?.[0]?.notes?.[0]?.body.includes("email"),
      "note saved",
    );
    await content.getByRole("button", { name: "Preview" }).click();
    await content.locator(".note-rendered h2").getByText("Plan").waitFor();
    assert.equal(await content.locator(".note-rendered strong").innerText(), "paper");
    await content.locator(".note-rendered input[type=checkbox]").nth(1).check();
    // Another change reaches the page before the tick is saved (as when the page is slow):
    // the tick must survive the reload.
    await worker.evaluate(async () => {
      const { spaces } = await chrome.storage.local.get("spaces");
      const beta = spaces.find((x) => x.name === "Beta");
      beta.updated = (beta.updated || 0) + 1;
      await chrome.storage.local.set({ spaces });
    });
    await H.until(
      async () =>
        (await space("Alpha")).notes[0].notes[0].body ===
        "# Plan\n- [ ] read **paper**\n- [x] email",
      "box ticked in the text",
      5000,
    );
    await content.getByRole("button", { name: "Full screen" }).click();
    await content.locator(".note-editor.is-full").waitFor();
    await content.getByRole("button", { name: "Exit full screen" }).click();
    console.log("PASS notes: Markdown view, check boxes write back, full screen");

    // 8. Drag a tab row onto a workspace in the sidebar to move it there; with a selection,
    // D saves the selected tabs as resources.
    await ui.locator("#tabsBtn").click();
    const row = content.locator(".row", { hasText: "Page a1" }).first();
    await row.dragTo(ui.locator(".item", { hasText: "Beta" }).first());
    await H.until(
      async () => (await webTabs(betaWin)).some((t) => t.url === url("a1")),
      "dragged tab moved to Beta",
    );
    await ui.getByRole("button", { name: /^Beta/ }).first().click();
    await ui.bringToFront();
    await content.getByRole("checkbox", { name: /Page b1/ }).check();
    await ui.keyboard.press("d");
    await H.until(
      async () =>
        (await space("Beta")).resources?.some((sec) => sec.items.some((r) => r.url === url("b1"))),
      "D saved the selection",
    );
    assert.deepEqual(run.errors, []);
    console.log(
      "PASS drag a tab onto a sidebar workspace; D on a selection saves resources: no UI errors",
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
