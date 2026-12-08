// Acceptance test for the Workona-style workspace content: tab selection and bulk actions,
// resources, notes, tasks and My Tasks, description and property fields, sidebar sections,
// space templates, archive, content search, tab arranging and suspending, and the shortcuts.
const assert = require("node:assert/strict");
const path = require("node:path"),
  fs = require("node:fs/promises");
const H = require("./harness.cjs");
const extension = path.resolve(__dirname, "../dist/chromium");
const shot = async (page, name, width) => {
  if (!process.env.TABFOLIO_QA_DIR) return;
  if (width) await page.setViewportSize({ width, height: 900 });
  await page.screenshot({ path: path.join(process.env.TABFOLIO_QA_DIR, name + ".png") });
};

(async () => {
  const server = await H.startServer();
  const profile = await H.profileDir("content");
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
    const statusIs = (ui, text) =>
      H.until(async () => (await ui.locator("#status").innerText()) === text, "status: " + text);
    const url = (h) => server.url(h, "/", "Page " + h);

    // A window with a duplicate page, saved as "Docs".
    const win = await H.openWindow(worker, [url("c"), url("a"), url("b"), url("a")]);
    await H.until(async () => (await webTabs(win)).length === 4, "pages open");
    const ui = await H.manager(context, worker, base, win);
    await ui.setViewportSize({ width: 1280, height: 900 });
    await H.saveWindow(ui, "Docs", 4, saved);
    const dialog = ui.locator("#ask");
    const content = ui.locator("#content");

    // 0. The manager tab shows the workspace it holds: its name as the title, and its first
    // letter on its colour as the icon; a colour change shows at once.
    const icon = async () =>
      decodeURIComponent(
        (await ui.locator('link[rel="icon"]').getAttribute("href")).replace(
          "data:image/svg+xml,",
          "",
        ),
      );
    await H.until(async () => (await ui.title()) === "Docs · Tabfolio", "tab title");
    assert.match(await icon(), />D<\/text>/);
    assert.match(await icon(), /fill="#475569"/);
    await worker.evaluate(async () => {
      const { spaces } = await chrome.storage.local.get("spaces");
      spaces.find((x) => x.name === "Docs").color = "purple";
      await chrome.storage.local.set({ spaces });
    });
    await H.until(async () => /fill="#8b5cf6"/.test(await icon()), "icon recoloured");
    const managerTab = (await tabsOf(win)).find((t) => t.url.startsWith(base + "workspace.html#"));
    assert.equal(managerTab.title, "Docs · Tabfolio");
    console.log("PASS the manager tab shows the workspace name and its letter on its colour");

    // 1. Select a range of three tabs (Shift on the last) and save them as resources.
    await content.getByRole("checkbox", { name: "Select “Page c”" }).click();
    await content
      .getByRole("checkbox", { name: "Select “Page b”" })
      .click({ modifiers: ["Shift"] });
    const bulk = content.getByRole("toolbar", { name: "Selection" });
    assert.match(await bulk.innerText(), /3 selected/);
    await shot(ui, "tabs-selection");
    await bulk.getByRole("button", { name: "Save as resources" }).click();
    await statusIs(ui, "Saved 3 resources.");
    let docs = await space("Docs");
    assert.deepEqual(
      docs.resources.map((x) => [x.title, x.items.map((r) => r.title)]),
      [["Resources", ["Page c", "Page a", "Page b"]]],
    );
    console.log("PASS tab selection with Shift range; save selected tabs as resources");

    // 2. Resources view: add one by address, see which are open, rename the section.
    await ui.locator("#resourcesBtn").click();
    const card = content.getByRole("region", { name: "Resources" });
    assert.equal(await card.locator(".row.resource.is-open").count(), 3);
    await card.getByRole("button", { name: "Add resources" }).click();
    await dialog.getByLabel("Web address").fill(url("d").replace(/^http:\/\//, "http://"));
    await dialog.getByLabel("Title").fill("Reading");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await statusIs(ui, "Saved 1 resource.");
    await card.getByRole("button", { name: "Section actions" }).click();
    await ui.getByRole("menuitem", { name: "Rename section" }).click();
    await dialog.getByLabel("Name").fill("Library");
    await dialog.getByRole("button", { name: "Save" }).click();
    await content.getByRole("region", { name: "Library" }).waitFor();
    docs = await space("Docs");
    assert.deepEqual(
      docs.resources[0].items.map((r) => r.title),
      ["Page c", "Page a", "Page b", "Reading"],
    );
    await shot(ui, "resources");
    console.log("PASS resources: add by address, open marker, rename section");

    // 3. Notes save themselves while typing.
    await ui.locator("#notesBtn").click();
    await content.getByRole("button", { name: "New note" }).first().click();
    await content.getByLabel("Title (optional)").fill("Plan");
    await content
      .getByRole("textbox", { name: "Note", exact: true })
      .fill("chapter two needs data");
    await H.until(
      async () => (await space("Docs")).notes?.[0]?.notes?.[0]?.body === "chapter two needs data",
      "note autosaved",
    );
    assert.equal((await space("Docs")).notes[0].notes[0].title, "Plan");
    await shot(ui, "notes");
    console.log("PASS notes autosave title and body");

    // 4. Tasks: add, star for Today, see it in My Tasks, complete it there.
    await ui.locator("#tasksBtn").click();
    const add = content.getByRole("textbox", { name: "Add a task" });
    await add.fill("Email supervisor");
    await add.press("Enter");
    await H.until(async () => (await space("Docs")).tasks?.length === 1, "task added");
    await content.getByRole("button", { name: "Add to Today" }).click();
    await H.until(async () => (await space("Docs")).tasks[0].list === "today", "task starred");
    await ui.locator("#myTasks").click();
    const today = content.getByRole("region", { name: "Today" });
    await today.getByText("Email supervisor").waitFor();
    await today.getByRole("textbox", { name: "Add a task" }).fill("Buy coffee");
    await today.getByRole("textbox", { name: "Add a task" }).press("Enter");
    await H.until(async () => (await local("tasks"))?.[0]?.title === "Buy coffee", "own task");
    await shot(ui, "my-tasks");
    await today.getByRole("checkbox", { name: "Mark “Email supervisor” done" }).click();
    await H.until(async () => (await space("Docs")).tasks[0].done === true, "task done");
    console.log("PASS tasks: add, star to Today, My Tasks lists own and workspace tasks, complete");

    // 5. Description and a property field from the workspace menu.
    await ui.getByRole("button", { name: /^Docs/ }).first().click();
    await ui.locator("#tabsBtn").click();
    const more = () => ui.locator(".commands").getByRole("button", { name: "More actions" });
    await more().click();
    await ui.getByRole("menuitem", { name: "Add a description" }).click();
    await dialog.getByLabel("Description").fill("Thesis writing, spring term");
    await dialog.getByRole("button", { name: "Save" }).click();
    await more().click();
    await ui.getByRole("menuitem", { name: "Add property field" }).click();
    await dialog.getByLabel("Label").fill("Due");
    await dialog.getByLabel("Value").fill("May 30");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await ui.locator(".about").getByText("Thesis writing, spring term").waitFor();
    await ui.locator(".about .prop").getByText("May 30").waitFor();
    console.log("PASS description and property field shown under the title");

    // 6. Close duplicates and sort in the open window.
    await content.getByRole("button", { name: "Tab actions" }).click();
    await ui.getByRole("menuitem", { name: "Close duplicate tabs" }).click();
    await statusIs(ui, "Closed duplicates (1 tab).");
    await H.until(async () => (await webTabs(win)).length === 3, "duplicate closed");
    await content.getByRole("button", { name: "Tab actions" }).click();
    await ui.getByRole("menuitem", { name: "Sort alphabetically" }).click();
    await H.until(
      async () =>
        (await webTabs(win)).map((t) => t.title).join() === "Page a,Page b,Page c" &&
        (await space("Docs")).current.tabs.map((t) => t.title).join() === "Page a,Page b,Page c",
      "sorted window and layout",
    );
    console.log("PASS close duplicate tabs and sort alphabetically, in the window and the layout");

    // 7. Template from Docs, then a new workspace from it inside a new section.
    await more().click();
    await ui.getByRole("menuitem", { name: "Save as space template" }).click();
    await dialog.getByLabel("Template name").fill("Thesis kit");
    await dialog.getByRole("button", { name: "Save" }).click();
    await statusIs(ui, "Saved the template “Thesis kit”.");
    await ui.getByRole("button", { name: "New…" }).click();
    await ui.getByRole("menuitem", { name: "New section" }).click();
    await dialog.getByLabel("Name").fill("School");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await H.until(async () => (await local("sections"))?.[0]?.name === "School", "section");
    await ui.getByRole("button", { name: "New…" }).click();
    await ui.getByRole("menuitem", { name: "New workspace" }).click();
    await dialog.getByLabel("Workspace name").fill("Paper two");
    await dialog.getByLabel("Template").selectOption({ label: "Thesis kit" });
    await dialog.getByLabel("Section").selectOption({ label: "School" });
    await dialog.getByRole("button", { name: "Create" }).click();
    await statusIs(ui, "Created “Paper two”.");
    const two = await space("Paper two");
    const school = (await local("sections"))[0];
    assert.equal(two.section, school.id);
    assert.deepEqual(
      two.current.tabs.map((t) => t.title),
      ["Page a", "Page b", "Page c"],
    );
    assert.equal(two.resources[0].items.length, 4);
    assert.equal(two.notes[0].notes[0].body, "chapter two needs data");
    assert.equal(two.tasks?.length ?? 0, 0, "completed tasks are not copied");
    assert.equal(two.description, "Thesis writing, spring term");
    const group = ui.locator("aside .group").filter({ hasText: "School" });
    await group.getByRole("button", { name: /Paper two/ }).waitFor();
    await shot(ui, "sections");
    console.log("PASS space template and a new workspace from it in a new sidebar section");

    // 8. Archive and unarchive.
    await more().click();
    await ui.getByRole("menuitem", { name: "Archive" }).click();
    await statusIs(ui, "Archived “Paper two”.");
    await H.until(async () => (await space("Paper two")).archived === true, "archived");
    assert.equal(await group.getByRole("button", { name: /Paper two/ }).count(), 0);
    await ui.locator("aside .archive-toggle").click();
    const archivedRow = ui.locator("aside .archive .item-row").filter({ hasText: "Paper two" });
    await archivedRow.hover();
    await archivedRow.getByRole("button", { name: "Unarchive" }).click();
    await H.until(async () => !(await space("Paper two")).archived, "unarchived");
    console.log("PASS archive hides a workspace from Saved; unarchive brings it back");

    // 9. Search finds notes and resources, and a "notes" prefix narrows to notes.
    await ui.locator("#search").fill("chapter two");
    await content.getByText("Resources, notes and tasks").waitFor();
    assert.ok((await content.locator(".row").count()) >= 2);
    await ui.locator("#search").fill("notes plan");
    await H.until(
      async () => (await content.locator(".row").count()) === 2,
      "notes filter: one note in each workspace",
    );
    await content.locator(".row").first().click();
    await content.getByLabel("Title (optional)").waitFor();
    assert.equal(await ui.locator("#notesBtn").getAttribute("aria-pressed"), "true");
    console.log("PASS search across notes and resources, with a kind prefix");

    // 10. Split view shows two views side by side.
    await ui.getByRole("button", { name: /^Docs/ }).first().click();
    await ui.locator(".split-toggle").click();
    assert.equal(await content.locator(".split-pane").count(), 2);
    await shot(ui, "split");
    await ui.locator(".split-toggle").click();
    console.log("PASS split view");

    // 11. Shortcut: ⌥W opens the quick panel over the page; Enter saves the tab as a resource
    // of the window's own workspace, which is selected first. (Headless browsers cannot show
    // the toolbar popup, so the panel opens in its small window, as it does where popups fail.)
    await worker.evaluate(() => globalThis.TabfolioTest.quickInWindow());
    const fresh = await worker.evaluate(
      async ({ windowId, url }) => (await chrome.tabs.create({ windowId, url })).id,
      { windowId: win, url: url("e") },
    );
    await H.until(
      async () => (await tabsOf(win)).find((t) => t.id === fresh)?.status === "complete",
      "page e loaded",
    );
    const panelOpened = context.waitForEvent("page", (p) => p.url().includes("quick.html"));
    await worker.evaluate(() => globalThis.TabfolioTest.command("save-tab"));
    const panel = await panelOpened;
    await panel.waitForLoadState();
    assert.match(panel.url(), new RegExp("tab=" + fresh));
    await panel.locator('.quick-list [aria-selected="true"]').getByText("Docs").waitFor();
    await panel.locator("#quickSpace").press("Enter");
    await H.until(
      async () => (await space("Docs")).resources[0].items.some((r) => r.url === url("e")),
      "shortcut saved the tab",
    );
    await H.until(() => panel.isClosed(), "panel closes itself");
    console.log(
      "PASS ⌥W opens the quick panel; Enter saves the tab to its workspace and closes it",
    );

    // 12. "Suspend all tabs" discards every background web tab of the workspace, never the
    // active tab or the manager. A real tabs.discard crashes the harness browser (Chrome for
    // Testing under Playwright) shortly afterwards, with or without Tabfolio, so the worker's
    // discard is replaced by a recorder here.
    await worker.evaluate(() => {
      globalThis.__discarded = [];
      chrome.tabs.discard = async (id) => {
        globalThis.__discarded.push(id);
        return { id, discarded: true };
      };
    });
    await worker.evaluate(
      async ({ windowId, url }) => {
        const m = (await chrome.tabs.query({ windowId })).find((t) => t.url.startsWith(url));
        await chrome.tabs.update(m.id, { active: true });
      },
      { windowId: win, url: base + "workspace.html" },
    );
    await ui.locator("#tabsBtn").click();
    await content.getByRole("button", { name: "Tab actions" }).click();
    await ui.getByRole("menuitem", { name: "Suspend all tabs" }).click();
    const background = (await webTabs(win)).map((t) => t.id).sort();
    await statusIs(ui, "Suspended " + background.length + " tabs.");
    assert.deepEqual((await worker.evaluate(() => globalThis.__discarded)).sort(), background);
    console.log("PASS suspend all tabs discards each background web tab, not the manager");

    // 13. ⌥T (the toolbar button) shows the manager tab, and pressed there goes back to the page;
    // in a window without a manager tab it opens one.
    const activeIn = async (id) => (await tabsOf(id)).find((t) => t.active);
    const toggle = async (id) =>
      worker.evaluate(
        async (tab) => globalThis.TabfolioTest.toggleManager(tab),
        await activeIn(id),
      );
    const pageTab = (await webTabs(win)).find((t) => t.url === url("b"));
    await worker.evaluate((id) => chrome.tabs.update(id, { active: true }), pageTab.id);
    await toggle(win);
    assert.match((await activeIn(win)).url, /workspace\.html#/);
    await toggle(win);
    assert.equal((await activeIn(win)).id, pageTab.id);
    const plain = await H.openWindow(worker, [url("p")]);
    await toggle(plain);
    await H.until(
      async () => (await activeIn(plain)).url === base + "workspace.html",
      "manager opened",
    );
    assert.equal((await activeIn(plain)).index, 0);
    await toggle(plain);
    assert.equal((await activeIn(plain)).url, url("p"));
    console.log(
      "PASS ⌥T shows the manager tab, goes back to the page, and opens one where missing",
    );

    // 14. There, in an unsaved window, the page shows that window (not another workspace) and
    // ⌥T opens no dialog; "Save this window" saves it, and the tab is pinned with the letter.
    await toggle(plain);
    const plainUi = await H.manager(context, worker, base, plain);
    await plainUi.getByText("This is the current window.", { exact: false }).waitFor();
    assert.equal(await plainUi.title(), "Tabfolio");
    const editor = plainUi.locator("#editor");
    await plainUi.waitForTimeout(800);
    assert.equal(await editor.isVisible(), false, "⌥T opens no save dialog");
    await plainUi.locator("#create").click();
    await editor.waitFor({ state: "visible" });
    await editor.getByLabel("Workspace name").fill("Xplore");
    await editor.getByRole("button", { name: "Save workspace" }).click();
    await H.until(async () => (await space("Xplore"))?.current.tabs.length === 1, "Xplore saved");
    await H.until(async () => (await plainUi.title()) === "Xplore · Tabfolio", "saved tab title");
    const pinned = (await tabsOf(plain)).find((t) => t.url.startsWith(base + "workspace.html#"));
    assert.equal(pinned.pinned, true);
    assert.match(
      decodeURIComponent(await plainUi.locator('link[rel="icon"]').getAttribute("href")),
      />X<\/text>/,
    );
    console.log(
      "PASS ⌥T in an unsaved window shows it with no dialog; saved, its tab is pinned with its letter",
    );

    // 15. In a Workona window, the name comes from Workona's own tab (served locally here).
    await context.route("https://workona.com/**", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<title>X research | Workona</title><p>Workona</p>",
      }),
    );
    const wkWin = await H.openWindow(worker, [url("w"), url("q")]);
    await H.until(() => context.pages().some((p) => p.url() === url("w")), "page w");
    await context
      .pages()
      .find((p) => p.url() === url("w"))
      .goto("https://workona.com/0/x");
    await H.until(
      async () => (await tabsOf(wkWin)).some((t) => t.title === "X research | Workona"),
      "Workona tab titled",
    );
    await toggle(wkWin);
    const wkUi = await H.manager(context, worker, base, wkWin);
    const wkEditor = wkUi.locator("#editor");
    await wkUi.locator("#create").click();
    await wkEditor.waitFor({ state: "visible" });
    assert.equal(await wkEditor.getByLabel("Workspace name").inputValue(), "X research");
    await wkEditor.getByRole("button", { name: "Save workspace" }).click();
    await H.until(async () => (await wkUi.title()) === "X research · Tabfolio", "X tab title");
    console.log(
      "PASS Save this window in a Workona window suggests its Workona name; its tab shows X",
    );

    await shot(ui, "content-mobile", 390);
    assert.deepEqual(run.errors, []);
    console.log("PASS no UI errors");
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
