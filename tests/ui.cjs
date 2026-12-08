// Acceptance test for the manager UI: hover preview, opening without duplicates across
// windows, tab and workspace actions, settings and the Workona import.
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
  const profile = await H.profileDir("ui");
  let run;
  try {
    run = await H.launch(profile, extension);
    const { context, worker, base } = run;
    const saved = () =>
      worker.evaluate(async () => (await chrome.storage.local.get("spaces")).spaces || []);
    const space = async (name) => (await saved()).find((s) => s.name === name);
    const windowsCount = () => worker.evaluate(async () => (await chrome.windows.getAll()).length);
    const tabsOf = (id) => worker.evaluate((id) => chrome.tabs.query({ windowId: id }), id);
    const anchorWindow = async (id) => {
      const all = await worker.evaluate(() => chrome.tabs.query({}));
      return all.find((t) => t.url === base + "workspace.html#" + id)?.windowId;
    };
    const alphaUrls = ["a1", "a2", "a3"].map((h) => server.url(h, "/", "Page " + h));
    const betaUrls = ["b1", "b2"].map((h) => server.url(h, "/", "Page " + h));

    const winA = await H.openWindow(worker, alphaUrls);
    const alphaUi = await H.manager(context, worker, base, winA);
    await H.saveWindow(alphaUi, "Alpha", 3, saved);
    const winB = await H.openWindow(worker, betaUrls);
    const betaUi = await H.manager(context, worker, base, winB);
    await H.saveWindow(betaUi, "Beta", 2, saved);
    const alpha = await space("Alpha");

    // 1. Hovering the sidebar item previews the tabs without any page request.
    server.reset();
    const item = betaUi.getByRole("button", { name: /Alpha/ });
    await item.hover();
    const preview = betaUi.locator(".preview");
    await preview.waitFor({ state: "visible" });
    assert.equal(await preview.locator(".prow").count(), 3);
    assert.match(await preview.locator(".preview-head").innerText(), /Alpha[\s\S]*3 tabs · 3 open/);
    await shot(betaUi, "preview");
    await betaUi.mouse.move(700, 500);
    await preview.waitFor({ state: "hidden" });
    await item.focus();
    await betaUi.keyboard.press("ArrowRight");
    await preview.waitFor({ state: "visible" });
    assert.equal(await betaUi.evaluate(() => document.activeElement?.className), "prow");
    await betaUi.keyboard.press("Escape");
    await preview.waitFor({ state: "hidden" });
    assert.equal(
      await betaUi.evaluate(() => document.activeElement?.textContent?.includes("Alpha")),
      true,
    );
    assert.deepEqual(server.pages(), []);
    console.log("PASS hover and keyboard preview list the tabs with no page request");

    // 2. A page open in another window is activated instead of being opened again.
    await worker.evaluate((id) => chrome.windows.remove(id), winA);
    await H.wait(1700);
    assert.equal((await space("Alpha")).current.tabs.length, 3);
    await worker.evaluate(
      ({ windowId, url }) => chrome.tabs.create({ windowId, url, active: false }),
      { windowId: winB, url: alphaUrls[0] },
    );
    await H.until(
      async () =>
        (await tabsOf(winB)).some((t) => t.url === alphaUrls[0] && t.status === "complete"),
      "a1 in Beta",
    );
    const before = await windowsCount();
    server.reset();
    await betaUi.getByRole("button", { name: /Alpha/ }).click();
    await betaUi.locator("#content .row").first().waitFor();
    await betaUi.locator("#content .row").first().click();
    await H.until(
      async () =>
        (await betaUi.locator("#status").innerText()) ===
        "Switched to the open tab in another window.",
      "switched elsewhere",
    );
    assert.equal(await windowsCount(), before);
    assert.equal((await tabsOf(winB)).find((t) => t.url === alphaUrls[0]).active, true);
    assert.deepEqual(server.pages(), []);
    console.log(
      "PASS opening a saved tab that is open in another window switches to it: no window, no request",
    );

    // With the setting off, the workspace opens as usual (lazily) around that page.
    await betaUi.locator("#settings").click();
    await betaUi.locator("#prefs input").first().uncheck();
    await betaUi.getByRole("button", { name: "Done" }).click();
    await H.until(
      async () =>
        (await worker.evaluate(async () => (await chrome.storage.local.get("settings")).settings))
          ?.preferExisting === false,
      "setting saved",
    );
    await betaUi.locator("#content .row").first().click();
    let alphaWin;
    await H.until(async () => {
      alphaWin = await anchorWindow(alpha.id);
      return alphaWin !== undefined && (await tabsOf(alphaWin)).length === 4;
    }, "Alpha reopened");
    await H.until(() => server.pages().length === 1, "a1 requested once");
    await H.wait(500);
    assert.deepEqual(
      server.pages().map((r) => r.host),
      ["a1.localhost"],
    );
    assert.equal(
      (await tabsOf(alphaWin)).filter((t) => t.url.startsWith(base + "lazy.html#")).length,
      2,
    );
    await betaUi.locator("#settings").click();
    await betaUi.locator("#prefs input").first().check();
    await betaUi.getByRole("button", { name: "Done" }).click();
    console.log("PASS with the setting off the workspace opens lazily around the chosen page");

    // 3. Closing the workspace's window from another manager saves it and frees the window.
    await betaUi.getByRole("button", { name: "More actions" }).click();
    await betaUi.getByRole("menuitem", { name: "Close window" }).click();
    await H.until(
      async () =>
        (await betaUi.locator("#status").innerText()) ===
        "Closed the window of “Alpha”. Its tabs are saved.",
      "window closed",
    );
    assert.equal(await anchorWindow(alpha.id), undefined);
    assert.equal((await space("Alpha")).current.tabs.length, 3);
    await H.until(
      async () => (await betaUi.locator("#content .badge.saved").count()) === 3,
      "all saved",
    );
    console.log("PASS close window keeps the three saved tabs");

    // 4. Row actions on a closed workspace: remove a saved tab (previous layout stays in History).
    const second = betaUi.locator("#content .row").nth(1);
    await second.hover();
    await second.getByRole("button", { name: "Remove from workspace" }).click();
    await H.until(async () => (await space("Alpha")).current.tabs.length === 2, "tab removed");
    assert.deepEqual(
      (await space("Alpha")).current.tabs.map((t) => t.url),
      [alphaUrls[0], alphaUrls[2]],
    );
    assert.equal((await space("Alpha")).history[0].tabs.length, 3);
    await H.until(
      async () => /Removed “Page a2”/.test(await betaUi.locator("#status").innerText()),
      "removed status",
    );
    // Closing a live tab from the row of an open workspace.
    const b = betaUi.getByRole("button", { name: /Beta/ });
    await b.click();
    // Beta's window now holds b1, b2 and the a1 tab added above.
    await H.until(
      async () => (await betaUi.locator("#content .badge.open").count()) === 3,
      "Beta rows",
    );
    const row = betaUi.locator("#content .row").nth(1);
    await row.hover();
    await row.getByRole("button", { name: "Close tab" }).click();
    await H.until(
      async () => (await tabsOf(winB)).filter((t) => t.url === betaUrls[1]).length === 0,
      "b2 closed",
    );
    await H.until(
      async () => (await space("Beta")).current.tabs.length === 2,
      "Beta recorded (a1 joined the window)",
    );
    console.log("PASS remove a saved tab and close a live tab from the rows");

    // 5. Rename, colour, reorder and delete from the workspace menu.
    await betaUi.getByRole("button", { name: /Alpha/ }).click();
    await betaUi.getByRole("button", { name: "More actions" }).click();
    await betaUi.getByRole("menuitem", { name: "Rename" }).click();
    await betaUi.getByLabel("New name").fill("Alpha two");
    await betaUi.getByRole("button", { name: "Rename", exact: true }).last().click();
    await betaUi.getByRole("heading", { name: "Alpha two" }).waitFor();
    await betaUi.getByRole("button", { name: "More actions" }).click();
    await betaUi.getByRole("menuitem", { name: "Teal" }).click();
    await H.until(async () => (await space("Alpha two"))?.color === "teal", "colour saved");
    await betaUi.locator("#spaces .item-icon[data-color=teal]").waitFor();
    await shot(betaUi, "menu");
    await betaUi.getByRole("button", { name: "More actions" }).click();
    await betaUi.getByRole("menuitem", { name: "Move down" }).click();
    await H.until(
      async () => (await saved()).map((s) => s.name).join() === "Beta,Alpha two",
      "reordered",
    );
    await betaUi.getByRole("button", { name: "More actions" }).click();
    await betaUi.getByRole("menuitem", { name: "Delete workspace" }).click();
    assert.match(await betaUi.locator("#confirm").innerText(), /Delete “Alpha two”/);
    await betaUi.locator("#confirm").getByRole("button", { name: "Delete" }).click();
    await H.until(async () => (await saved()).length === 1, "deleted");
    await H.until(
      async () => (await betaUi.locator("#status").innerText()) === "Deleted “Alpha two”.",
      "deleted status",
    );
    console.log("PASS rename, colour, reorder and delete");

    // 6. A Workona export imports as workspaces with colours and resources; demo archives are skipped.
    const workona = {
      User: { email: "x@example.test" },
      Workspaces: [
        {
          title: "Ungrouped",
          workspaces: [
            {
              title: "Thesis",
              color: "purple",
              tabs: [
                { title: "Paper", url: server.url("paper", "/", "Paper") },
                { title: "Paper", url: server.url("paper", "/", "Paper") },
              ],
              resources: [
                {
                  title: "Links",
                  resources: [
                    {
                      title: "Dataset",
                      url: server.url("data", "/", "Dataset"),
                      description: null,
                    },
                  ],
                },
              ],
              notes: [],
              tasks: [],
            },
            { title: "Empty", color: "red", tabs: [], resources: [], notes: [], tasks: [] },
            {
              title: "CTF",
              tabs: [
                { title: "", url: server.url("ctf", "/x", "CTF") },
                { title: "Bad", url: "chrome://extensions" },
              ],
              resources: [],
            },
          ],
        },
      ],
      "Archived Workspaces": [
        {
          title: "Team Meeting",
          tabs: [{ title: "Demo", url: "https://workona.com/example/?title=Demo" }],
          resources: [],
        },
      ],
      "My Tasks": { Today: [], Soon: [] },
    };
    await betaUi.locator("#file").setInputFiles({
      name: "userData-export.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(workona)),
    });
    await H.until(
      async () => (await betaUi.locator("#status").innerText()) === "Imported 2 workspaces.",
      "workona imported",
    );
    const thesis = await space("Thesis");
    assert.equal(thesis.color, "purple");
    assert.deepEqual(
      thesis.current.tabs.map((t) => t.title),
      ["Paper"],
    );
    assert.deepEqual(
      thesis.resources.map((x) => [x.title, x.items.map((r) => r.title)]),
      [["Links", ["Dataset"]]],
    );
    const ctf = await space("CTF");
    assert.equal(ctf.color, undefined);
    assert.deepEqual(
      ctf.current.tabs.map((t) => t.title),
      ["ctf.localhost"],
    );
    assert.equal(await space("Team Meeting"), undefined);
    await betaUi.getByRole("heading", { name: "Thesis" }).waitFor();
    console.log(
      "PASS Workona export import: colours kept, resources kept as resources, demo archive skipped",
    );

    // 7. An open, unsaved window holding all of an imported workspace's pages links itself.
    const importSpace = (name, urls) =>
      betaUi.locator("#file").setInputFiles({
        name: name + ".json",
        mimeType: "application/json",
        buffer: Buffer.from(
          JSON.stringify({
            format: "tabfolio/v1",
            spaces: [
              {
                name,
                current: {
                  time: 1700000000000,
                  tabs: urls.map((u) => ({ url: u, title: name[0], pinned: false, active: false })),
                },
                history: [],
                recovery: null,
              },
            ],
          }),
        ),
      });
    const gammaUrls = ["g1", "g2", "g3", "g4"].map((h) => server.url(h, "/", "Page " + h));
    const winG = await H.openWindow(worker, gammaUrls);
    server.reset();
    await importSpace("Gamma", gammaUrls.slice(0, 3));
    await H.until(async () => !!(await space("Gamma")), "Gamma imported");
    const gamma = await space("Gamma");
    await H.until(async () => (await anchorWindow(gamma.id)) === winG, "Gamma linked by itself");
    await H.until(
      async () => (await space("Gamma")).current.tabs.length === 4,
      "live window recorded",
    );
    assert.equal((await space("Gamma")).history[0].tabs.length, 3);
    assert.equal(
      (await tabsOf(winG)).find((t) => t.url.startsWith(base + "workspace.html#")).active,
      false,
    );
    await H.until(
      async () =>
        (await betaUi.locator("#status").innerText()) ===
        "Linked this window to “Gamma” automatically.",
      "auto-link status",
    );
    // The banner goes on the next render after the status line, not with it.
    await H.until(
      async () => (await betaUi.locator(".link-banner").count()) === 0,
      "no link banner",
    );
    await betaUi.locator("aside").getByRole("button", { name: /Gamma/ }).waitFor();
    assert.deepEqual(server.pages(), []);
    console.log(
      "PASS a window holding all pages of an imported workspace links itself: bound, recorded, nothing reloaded",
    );

    // A weaker match (3 of 5 pages) is offered, shown on both sides, and linked on request.
    const deltaUrls = ["d1", "d2", "d3", "d4", "d5"].map((h) => server.url(h, "/", "Page " + h));
    const winD = await H.openWindow(worker, [
      ...deltaUrls.slice(0, 3),
      server.url("stray", "/", "Stray"),
    ]);
    server.reset();
    await importSpace("Delta", deltaUrls);
    await H.until(async () => !!(await space("Delta")), "Delta imported");
    const banner = betaUi.locator(".link-banner");
    await banner.waitFor({ state: "visible" });
    assert.match(await banner.innerText(), /d1\.localhost \+ 3 → Delta \(3 of 5 tabs\)/);
    await shot(betaUi, "link");
    assert.equal(await betaUi.locator("#link").innerText(), "Link to “d1.localhost + 3”");
    assert.equal(
      await betaUi.locator("#restore").evaluate((b) => b.classList.contains("btn-primary")),
      false,
    );
    const deltaWindowItem = betaUi
      .locator("aside")
      .getByRole("button", { name: /d1\.localhost \+ 3/ });
    assert.match(await deltaWindowItem.innerText(), /≈ Delta/);
    await deltaWindowItem.hover();
    await betaUi.locator(".preview").waitFor({ state: "visible" });
    await betaUi.locator(".preview").getByRole("button", { name: "Link to “Delta”" }).waitFor();
    await betaUi.mouse.move(700, 600);
    await betaUi.locator(".preview").waitFor({ state: "hidden" });
    await banner.getByRole("button", { name: "Link", exact: true }).click();
    const delta = await space("Delta");
    await H.until(async () => (await anchorWindow(delta.id)) === winD, "Delta bound to its window");
    await H.until(
      async () => (await space("Delta")).current.tabs.length === 4,
      "Delta records the live window",
    );
    assert.equal((await space("Delta")).history[0].tabs.length, 5);
    await H.until(
      async () =>
        (await betaUi.locator("#status").innerText()) === "Linked this window to “Delta”.",
      "linked status",
    );
    await banner.waitFor({ state: "hidden" });
    assert.deepEqual(server.pages(), []);
    assert.deepEqual(run.errors, []);
    console.log(
      "PASS a weaker match is offered in the banner, sidebar and preview, and links on request: no UI errors",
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
