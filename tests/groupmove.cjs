// Acceptance test for moving a whole browser tab group: from a window's page through "Move group
// to…" into another open window, by dragging its head onto a closed workspace in the sidebar,
// from a closed workspace's saved layout into an open window and into another closed workspace,
// and onto the new-window drop zone. The group arrives as one (name, colour, its tabs in order),
// live tabs keep their page, and the layout it left forgets it.
const assert = require("node:assert/strict");
const path = require("node:path"),
  fs = require("node:fs/promises");
const H = require("./harness.cjs");
const extension = path.resolve(__dirname, "../dist/chromium");

(async () => {
  const server = await H.startServer();
  const profile = await H.profileDir("groupmove");
  let run;
  try {
    run = await H.launch(profile, extension);
    const { context, worker, base } = run;
    const saved = () =>
      worker.evaluate(async () => (await chrome.storage.local.get("spaces")).spaces || []);
    const space = async (name) => (await saved()).find((s) => s.name === name);
    const url = (h) => server.url(h, "/", "Page " + h);
    const windowIds = async () =>
      (await worker.evaluate(() => chrome.windows.getAll({ windowTypes: ["normal"] }))).map(
        (w) => w.id,
      );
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
    // A window's web pages in order (pending ones by the title they will get), with their group.
    const pagesIn = (windowId) =>
      worker.evaluate(async (windowId) => {
        const groups = new Map((await chrome.tabGroups.query({ windowId })).map((g) => [g.id, g]));
        return (await chrome.tabs.query({ windowId }))
          .filter((t) => !t.url.includes("/workspace.html"))
          .map((t) => {
            const g = groups.get(t.groupId);
            const lazy = new URLSearchParams(t.url.split("#")[1] || "").get("t");
            return {
              id: t.id,
              title: lazy ?? t.title,
              group: g ? [g.title, g.color] : null,
            };
          });
      }, windowId);
    const layout = async (name) => {
      const cur = (await space(name)).current;
      return cur.tabs.map((t) => [
        t.title,
        t.group === undefined ? null : [cur.groups[t.group].title, cur.groups[t.group].color],
      ]);
    };
    const saveAndClose = async (name, hosts, groups = []) => {
      const w = await H.openWindow(worker, hosts.map(url));
      for (const [members, props] of groups) await group(w, members, props);
      const page = await H.manager(context, worker, base, w);
      await H.saveWindow(page, name, hosts.length, saved);
      await H.until(
        async () => ((await space(name)).current.groups ?? []).length === groups.length,
        name + " groups saved",
      );
      await worker.evaluate((id) => chrome.windows.remove(id), w);
      await H.wait(1500);
    };

    await saveAndClose("Shelf", ["h1"]);
    await saveAndClose(
      "Conf",
      ["c1", "c2", "c3", "c4"],
      [
        [["c1", "c2"], { title: "A", color: "red" }],
        [["c3"], { title: "B", color: "green" }],
      ],
    );
    const dst = await H.openWindow(worker, [url("d1")]);
    const src = await H.openWindow(worker, ["s1", "s2", "s3", "s4"].map(url));
    await group(src, ["s2", "s3"], { title: "IJCAI", color: "red" });
    await group(src, ["s4"], { title: "RSS", color: "cyan" });
    const ui = await H.manager(context, worker, base, src);
    await ui.setViewportSize({ width: 1280, height: 900 });
    const content = ui.locator("#content");
    const head = (name) => content.locator(".group-head", { hasText: name }).first();
    const moveGroupMenu = async (name, place) => {
      await content.getByRole("button", { name: "Move group “" + name + "” to…" }).click();
      await ui.getByRole("menuitem", { name: place }).click();
    };
    const drag = async (source, target) => {
      await source.hover();
      await ui.mouse.down();
      const box = await source.boundingBox();
      await ui.mouse.move(box.x + 20, box.y + box.height / 2 + 12, { steps: 4 });
      const to = typeof target === "function" ? target() : target;
      await to.waitFor();
      const t = await to.boundingBox();
      await ui.mouse.move(t.x + t.width / 2, t.y + Math.min(t.height / 2, 10), { steps: 8 });
      await ui.mouse.up();
    };
    await head("IJCAI").waitFor();
    const before = server.pages().length;

    // 1. A live group through "Move group to…" into another open window.
    const ids = (await pagesIn(src)).filter((p) => p.group?.[0] === "IJCAI").map((p) => p.id);
    assert.equal(ids.length, 2);
    await moveGroupMenu("IJCAI", /d1\.localhost/);
    await H.until(async () => (await pagesIn(dst)).length === 3, "group arrived");
    assert.deepEqual(await pagesIn(dst), [
      { id: (await pagesIn(dst))[0].id, title: "Page d1", group: null },
      { id: ids[0], title: "Page s2", group: ["IJCAI", "red"] },
      { id: ids[1], title: "Page s3", group: ["IJCAI", "red"] },
    ]);
    assert.deepEqual(
      (await pagesIn(src)).map((p) => [p.title, p.group?.[0] ?? null]),
      [
        ["Page s1", null],
        ["Page s4", "RSS"],
      ],
    );
    console.log("PASS a live group moves into another window as one group, same tabs, in order");

    // 2. A live group's head dragged onto a closed workspace joins its saved layout, folded as
    // it was in the browser.
    await worker.evaluate(async (windowId) => {
      const [g] = await chrome.tabGroups.query({ windowId, title: "RSS" });
      await chrome.tabGroups.update(g.id, { collapsed: true });
    }, src);
    await content.locator(".group-head", { hasText: "collapsed in the browser" }).waitFor();
    await drag(head("RSS"), ui.locator(".item", { hasText: "Shelf" }));
    await H.until(async () => (await layout("Shelf")).length === 2, "Shelf holds RSS");
    assert.deepEqual(await layout("Shelf"), [
      ["Page h1", null],
      ["Page s4", ["RSS", "cyan"]],
    ]);
    assert.equal((await space("Shelf")).current.groups[0].collapsed, true, "saved folded");
    await H.until(async () => (await pagesIn(src)).length === 1, "s4 left its window");
    assert.equal(server.pages().length, before, "no live page reloaded");
    console.log("PASS a group's head dragged onto a closed workspace: saved there as a group");

    // 3. A saved group of a closed workspace into an open window: pending tabs, one group.
    await ui
      .getByRole("button", { name: /^Shelf/ })
      .first()
      .click();
    await head("RSS").waitFor();
    await moveGroupMenu("RSS", /d1\.localhost/);
    await H.until(async () => (await pagesIn(dst)).length === 4, "saved group arrived");
    assert.deepEqual((await pagesIn(dst))[3].group, ["RSS", "cyan"]);
    assert.equal((await pagesIn(dst))[3].title, "Page s4");
    assert.deepEqual(
      await worker.evaluate(async (windowId) => {
        const [g] = await chrome.tabGroups.query({ windowId, title: "RSS" });
        return g.collapsed;
      }, dst),
      true,
      "folded again in its new window",
    );
    await H.until(async () => (await layout("Shelf")).length === 1, "Shelf let RSS go");
    assert.equal((await space("Shelf")).current.groups, undefined, "no empty group left behind");
    console.log("PASS a saved group moves into an open window and leaves its saved layout");

    // 4. A saved group into another closed workspace; the groups left behind are renumbered.
    await ui.getByRole("button", { name: /^Conf/ }).first().click();
    await head("A").waitFor();
    await moveGroupMenu("A", /^Shelf/);
    await H.until(async () => (await layout("Shelf")).length === 3, "Shelf holds A");
    assert.deepEqual(await layout("Shelf"), [
      ["Page h1", null],
      ["Page c1", ["A", "red"]],
      ["Page c2", ["A", "red"]],
    ]);
    assert.deepEqual(await layout("Conf"), [
      ["Page c3", ["B", "green"]],
      ["Page c4", null],
    ]);
    console.log(
      "PASS a saved group moves between closed workspaces; the other group keeps its tabs",
    );

    // 5. A saved group's head onto the new-window drop zone.
    const known = await windowIds();
    await drag(head("B"), () => ui.locator("#dropNewWindow"));
    await H.until(async () => (await windowIds()).length === known.length + 1, "new window");
    const fresh = (await windowIds()).find((id) => !known.includes(id));
    await H.until(async () => {
      const [first] = await pagesIn(fresh);
      return first?.group?.[0] === "B" && first.title === "Page c3";
    }, "grouped there");
    assert.deepEqual(
      (await pagesIn(fresh)).map((p) => [p.title, p.group]),
      [["Page c3", ["B", "green"]]],
    );
    await H.until(async () => (await layout("Conf")).length === 1, "Conf let B go");
    assert.deepEqual(await layout("Conf"), [["Page c4", null]]);
    assert.deepEqual(run.errors, []);
    console.log("PASS a group dropped on the new-window zone opens there as a group; no UI errors");
  } finally {
    if (run) await run.context.close().catch(() => {});
    await server.close();
    await fs
      .rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
      .catch((e) => console.warn("profile left behind:", e.message));
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
