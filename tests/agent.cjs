// Acceptance test for the agent inbox: a command left by native/tabfolio_agent.py reaches
// Tabfolio through the helper and runs once. "group" gathers pages into a named tab group in a
// workspace's window: missing pages open as pending tabs (no request), a page already open joins
// the group, a group can be adopted under a new title, and running it again adds nothing.
// "windows" lists windows without page addresses. Unknown actions, pages that are not web pages
// and missing workspaces are refused.
const assert = require("node:assert/strict");
const path = require("node:path"),
  fs = require("node:fs/promises");
const { execFileSync } = require("node:child_process");
const H = require("./harness.cjs");
const extension = path.resolve(__dirname, "../dist/chromium");
const cli = path.resolve(__dirname, "../native/tabfolio_agent.py");

(async () => {
  const server = await H.startServer();
  const profile = await H.profileDir("agent");
  const helperRoot = await H.profileDir("agent-helper");
  const inbox = path.join(helperRoot, "agent");
  let run;
  try {
    run = await H.launch(profile, extension);
    const { context, base } = run;
    const worker = run.worker;
    execFileSync("node", [
      path.resolve(__dirname, "../scripts/helper.mjs"),
      "install",
      "--id",
      new URL(base).host,
      "--hosts-dir",
      path.join(profile, "NativeMessagingHosts"),
      "--helper-home",
      path.join(helperRoot, "home"),
      "--dir",
      path.join(helperRoot, "backups"),
      "--agent-dir",
      inbox,
    ]);
    const send = (...args) =>
      JSON.parse(
        execFileSync("python3", ["-I", cli, "--no-wait", ...args], {
          env: { ...process.env, TABFOLIO_AGENT_DIR: inbox },
        }),
      ).ids;
    const poll = () => worker.evaluate(() => globalThis.TabfolioTest.agentPoll());
    const url = (h) => server.url(h, "/", "Page " + h);
    const saved = () =>
      worker.evaluate(async () => (await chrome.storage.local.get("spaces")).spaces || []);
    const groupsOf = (windowId) =>
      worker.evaluate(
        async ({ windowId, lazy }) => {
          const tabs = await chrome.tabs.query({ windowId });
          const groups = await chrome.tabGroups.query({ windowId });
          return groups.map((g) => ({
            title: g.title,
            color: g.color,
            collapsed: g.collapsed,
            pages: tabs
              .filter((t) => t.groupId === g.id)
              .map((t) => {
                const u = t.pendingUrl || t.url;
                return u.startsWith(lazy)
                  ? "pending " + new URLSearchParams(u.split("#")[1]).get("u")
                  : u;
              }),
          }));
        },
        { windowId, lazy: base + "lazy.html#" },
      );

    // A saved workspace "Lab" with a2 in a group "Old", and a second, unsaved window.
    const lab = await H.openWindow(worker, [url("a1"), url("a2")]);
    await worker.evaluate(
      async ({ windowId, target }) => {
        const tab = (await chrome.tabs.query({ windowId })).find((t) => t.url === target);
        const id = await chrome.tabs.group({ tabIds: [tab.id], createProperties: { windowId } });
        await chrome.tabGroups.update(id, { title: "Old", color: "red" });
      },
      { windowId: lab, target: url("a2") },
    );
    await H.saveWindow(await H.manager(context, worker, base, lab), "Lab", 2, saved);
    await H.openWindow(worker, [url("z1")]);

    // 1. Off until the inbox exists: polling does nothing.
    assert.deepEqual(await poll(), []);

    // 2. Commands are taken from the inbox and answered, in order.
    server.reset();
    const ids = [
      ...send(
        "group",
        "--workspace",
        "lab",
        "--title",
        "1 Brain",
        "--color",
        "blue",
        "B one=" + url("b1"),
        url("b2"),
      ),
      ...send(
        "group",
        "--workspace",
        "Lab",
        "--title",
        "2 New",
        "--color",
        "green",
        "--reuse",
        "old",
        url("a2"),
        url("a1"),
        url("c1"),
      ),
      ...send("windows"),
      ...send("group", "--workspace", "Nope", "--title", "x", url("d1")),
    ];
    await fs.writeFile(
      path.join(inbox, "inbox", "zz-1.json"),
      JSON.stringify({ op: "group", workspace: "Lab", title: "x", tabs: ["javascript:alert(1)"] }),
    );
    await fs.writeFile(path.join(inbox, "inbox", "zz-2.json"), JSON.stringify({ op: "eval" }));
    const results = await poll();
    assert.deepEqual(
      results.map((r) => r.id),
      [...ids, "zz-1", "zz-2"],
    );
    assert.deepEqual(results[0].value, {
      window: lab,
      title: "1 Brain",
      kept: 0,
      adopted: 0,
      opened: 2,
    });
    assert.deepEqual(results[1].value, {
      window: lab,
      title: "2 New",
      renamedFrom: "Old",
      kept: 1,
      adopted: 1,
      opened: 1,
    });
    assert.deepEqual(
      results.slice(3).map((r) => [r.ok, r.error]),
      [
        [false, "no workspace named Nope"],
        [false, "not a web page: javascript:alert(1)"],
        [false, "unknown op: eval"],
      ],
    );
    // The results are in done/ for the command line; nothing waits in the inbox.
    assert.deepEqual((await fs.readdir(path.join(inbox, "inbox"))).length, 0);
    assert.equal((await fs.readdir(path.join(inbox, "done"))).length, 6);

    // 3. The window list names workspaces and groups, with no page address.
    const listed = results[2].value;
    const labRow = listed.find((w) => w.window === lab);
    assert.equal(labRow.workspace, "Lab");
    assert.equal(listed.filter((w) => w.workspace === null).length >= 1, true);
    assert.equal(JSON.stringify(listed).includes("localhost"), false);

    // 4. The window holds the groups; new pages are pending and were never requested.
    const expected = [
      {
        title: "2 New",
        color: "green",
        collapsed: true,
        pages: [url("a1"), url("a2"), "pending " + url("c1")],
      },
      {
        title: "1 Brain",
        color: "blue",
        collapsed: true,
        pages: ["pending " + url("b1"), "pending " + url("b2")],
      },
    ];
    const sorted = (g) =>
      g
        .map((x) => ({ ...x, pages: [...x.pages].sort() }))
        .sort((a, b) => a.title.localeCompare(b.title))
        .reverse();
    assert.deepEqual(sorted(await groupsOf(lab)), sorted(expected));
    assert.deepEqual(
      server
        .pages()
        .map((r) => r.host)
        .filter((h) => /^(b1|b2|c1)\./.test(h)),
      [],
      "pending pages make no request",
    );
    const pendingTitle = await worker.evaluate(
      async ({ windowId, lazy }) =>
        new URLSearchParams(
          (await chrome.tabs.query({ windowId }))
            .map((t) => t.pendingUrl || t.url)
            .find((u) => u.startsWith(lazy) && u.includes("b1"))
            .split("#")[1],
        ).get("t"),
      { windowId: lab, lazy: base + "lazy.html#" },
    );
    assert.equal(pendingTitle, "B one");

    // 5. The workspace records its groups by itself.
    await H.until(
      async () =>
        ((await saved()).find((s) => s.name === "Lab")?.current.groups || [])
          .map((g) => g.title)
          .sort()
          .join() === "1 Brain,2 New",
      "groups saved in the workspace",
    );

    // 6. The same command again changes nothing.
    send("group", "--workspace", "Lab", "--title", "1 Brain", url("b1"), url("b2"));
    const again = await poll();
    assert.deepEqual(again[0].value, {
      window: lab,
      title: "1 Brain",
      kept: 2,
      adopted: 0,
      opened: 0,
    });
    assert.deepEqual(sorted(await groupsOf(lab)), sorted(expected));

    console.log("PASS inbox commands by polling: group, windows, refusals");

    // 7. With the connection kept open, commands are answered without polling, within a second.
    await worker.evaluate(() => globalThis.TabfolioTest.agentConnect());
    await H.until(
      () => worker.evaluate(() => globalThis.TabfolioTest.agentConnected()),
      "agent connection open",
    );
    const ask = (...args) => {
      try {
        return JSON.parse(
          execFileSync("python3", ["-I", cli, "--timeout", "10", ...args], {
            env: { ...process.env, TABFOLIO_AGENT_DIR: inbox },
          }),
        );
      } catch (e) {
        return JSON.parse(String(e.stdout));
      }
    };
    const started = Date.now();
    const labTabs = ask("tabs", "--workspace", "Lab");
    assert.ok(Date.now() - started < 3000, "answered at once: " + (Date.now() - started) + " ms");
    assert.equal(labTabs.ok, true);
    assert.ok(labTabs.value.some((x) => x.url === url("a1") && x.group === "2 New"));
    assert.ok(
      labTabs.value.every((x) => !x.url.startsWith(base)),
      "Tabfolio's own tab not listed",
    );
    const [z1] = ask("tabs", "--query", "z1.").value;
    assert.ok(z1 && z1.window !== lab);
    console.log("PASS the open connection answers at once; tabs lists pages with their groups");

    // 8. Move a tab into the workspace's window, group it, pin it, then close it.
    const moved = ask("do", "move", "tabs=[" + z1.id + "]", 'to={"workspace":"Lab"}');
    assert.deepEqual(moved.value, { window: lab, moved: 1 });
    const grouped = ask("do", "group-tabs", "tabs=[" + z1.id + "]", "title=Z", "color=red");
    assert.equal(grouped.value.window, lab);
    assert.ok((await groupsOf(lab)).some((g) => g.title === "Z" && g.pages.includes(url("z1"))));
    assert.equal(ask("do", "pin", "tabs=[" + z1.id + "]").value.done, 1);
    assert.equal(
      await worker.evaluate(async (id) => (await chrome.tabs.get(id)).pinned, z1.id),
      true,
    );
    const manager = await worker.evaluate(
      async ({ windowId, home }) =>
        (await chrome.tabs.query({ windowId })).find((x) =>
          (x.pendingUrl || x.url).startsWith(home),
        ).id,
      { windowId: lab, home: base + "workspace.html" },
    );
    const refused = ask("do", "close", "tabs=[" + manager + "]");
    assert.equal(refused.ok, false);
    assert.match(refused.error, /Tabfolio's own tab/);
    assert.deepEqual(ask("do", "close", "tabs=[" + z1.id + "]").value, { closed: 1 });
    assert.equal(ask("tabs", "--query", "z1.").value.length, 0);
    console.log("PASS move, group, pin and close by id; Tabfolio's own tab is refused");

    // 8b. Moving a whole group keeps it whole (the browser used to drop all but one tab from it).
    ask(
      "do",
      "open",
      'urls=["' + url("t1") + '","' + url("t2") + '","' + url("t3") + '"]',
      "workspace=Lab",
    );
    const trio = ask("tabs", "--workspace", "Lab").value.filter((x) => /\/t[123]\./.test(x.url));
    assert.equal(trio.length, 3);
    const trioIds = JSON.stringify(trio.map((x) => x.id));
    ask("do", "group-tabs", "tabs=" + trioIds, "title=Trio", "color=green");
    assert.equal(
      ask("do", "move", "tabs=" + trioIds, 'to={"window":' + lab + "}", "index=0").ok,
      true,
    );
    const after = ask("tabs", "--workspace", "Lab").value;
    assert.deepEqual(
      after.slice(0, 3).map((x) => x.group),
      ["Trio", "Trio", "Trio"],
      "the group moved whole to the front",
    );
    assert.equal((await groupsOf(lab)).filter((g) => g.title === "Trio").length, 1);
    ask("do", "close", "tabs=" + trioIds);
    console.log("PASS moving a whole group keeps it together");

    // 9. Open pages pending, then close and reopen the workspace.
    server.reset();
    const opened = ask("do", "open", 'urls=["' + url("o1") + '"]', "workspace=Lab", "pending=true");
    assert.equal(opened.value.window, lab);
    assert.deepEqual(
      server.pages().filter((r) => /^o1\./.test(r.host)),
      [],
      "a pending page makes no request",
    );
    assert.equal(ask("do", "workspace-close", "workspace=Lab").ok, true);
    await H.until(
      async () =>
        !(await worker.evaluate(
          async (id) => !!(await chrome.windows.get(id).catch(() => null)),
          lab,
        )),
      "Lab window closed",
    );
    assert.equal(ask("do", "workspace-open", "workspace=Lab").ok, true);
    await H.until(
      async () =>
        (ask("workspaces").value.find((s) => s.name === "Lab")?.windows.length ?? 0) === 1,
      "Lab open again",
    );
    assert.ok(
      ask("tabs", "--workspace", "Lab").value.some((x) => x.url === url("o1")),
      "the opened page was saved with the workspace",
    );
    console.log("PASS open pending pages, close and reopen a workspace by name");

    assert.deepEqual(run.errors, []);
    console.log("agent: OK");
  } finally {
    await run?.context.close();
    await server.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
