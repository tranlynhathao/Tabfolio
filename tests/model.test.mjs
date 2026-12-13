import test from "node:test";
import { readFileSync } from "node:fs";
import * as TabfolioModel from "../src/model.ts";
import assert from "node:assert/strict";
import {
  workspace,
  record,
  versions,
  matchTabs,
  readBackup,
  FORMAT,
  webURL,
  bookmarkHTML,
  readContent,
  applyContent,
  templateOf,
  fromTemplate,
  searchContent,
  searchFilter,
} from "../src/model.ts";
const tab = (url, title) => ({ url, title, pinned: false, active: false });
const tabs = (n) =>
  Array.from({ length: n }, (_, i) => ({
    url: "https://example.test/" + i,
    title: "Page " + i,
    pinned: i === 0,
    active: i === 0,
  }));
test("a burst of 150 tab closures retains the complete set and bounded history", () => {
  const s = workspace("Study", tabs(150));
  for (let i = 149; i >= 0; i--) record(s, tabs(i));
  assert.equal(s.current.tabs.length, 0);
  assert.equal(s.history.length, 100);
  assert(versions(s).some((v) => v.tabs.length === 150));
});
test("metadata updates retain the last active page with the manager selected", () => {
  const s = workspace("A", tabs(2));
  assert.equal(
    record(
      s,
      tabs(2).map((t) => ({ ...t, active: false })),
    ),
    false,
  );
  record(
    s,
    tabs(2).map((t) => ({ ...t, title: "New" })),
  );
  assert.equal(s.history.length, 0);
});
test("restore matches duplicate URL occurrences, in order", () => {
  const [a, b] = tabs(2);
  assert.deepEqual(
    matchTabs(
      [a, b, a],
      [
        { ...a, id: 7 },
        { ...b, id: 9 },
      ],
    ).map((t) => t?.id),
    [7, 9, undefined],
  );
});
test("JSON round trip keeps history, HTML escapes text, blocked schemes are rejected", () => {
  const s = workspace("<study>", tabs(2));
  record(s, []);
  const [copy] = readBackup({ format: FORMAT, spaces: [s] });
  assert.equal(copy.name, s.name);
  assert.deepEqual(copy.history, s.history);
  assert.notEqual(copy.id, s.id);
  const html = bookmarkHTML([s]);
  assert(html.includes("&lt;study&gt;"));
  assert(html.includes("https://example.test/0"));
  for (const u of ["javascript:alert(1)", "file:///tmp/x", "https://me:secret@example.test"])
    assert.equal(webURL(u), false);
  assert.throws(() =>
    readBackup({
      format: FORMAT,
      spaces: [
        {
          ...s,
          current: {
            time: 0,
            tabs: [{ url: "javascript:void 0", title: "x" }],
          },
        },
      ],
    }),
  );
});

test("capture excludes private tabs and the previous Workona manager tab", () => {
  const { entry } = TabfolioModel;
  assert.equal(entry({ url: "https://workona.com/0/example/space/" }), null);
  assert.equal(entry({ url: "https://example.test", incognito: true }), null);
  assert.equal(entry({ url: "https://workona.com/help/" }).url, "https://workona.com/help/");
});

test("storage property order cannot create changes or duplicate imports", () => {
  const s = workspace("Study", tabs(2));
  const shuffled = s.current.tabs.map((t) => ({
    active: t.active,
    pinned: t.pinned,
    title: t.title,
    url: t.url,
  }));
  assert.equal(record(s, shuffled), false);
  const copy = { ...s, current: { ...s.current, tabs: shuffled } };
  assert.equal(TabfolioModel.backupSignature(s), TabfolioModel.backupSignature(copy));
});

const BASE = "chrome-extension://abc/lazy.html";
test("a pending tab is saved with its real URL and title, never the placeholder", () => {
  const { lazyURL, parseLazy, entry, realURL } = TabfolioModel;
  const saved = {
    url: "https://example.org/read/1?x=1&y=2#sec",
    title: "Notes & links",
  };
  const lazy = lazyURL(BASE, saved);
  assert(lazy.startsWith(BASE + "#"));
  assert.deepEqual(parseLazy(BASE, lazy), saved);
  assert.deepEqual(entry({ url: lazy, title: "whatever", pinned: true }, BASE), {
    ...saved,
    pinned: true,
    active: false,
  });
  assert.equal(realURL({ url: lazy }, BASE), saved.url);
  // Another extension's page, or a placeholder carrying a script URL, is not a tab to save.
  assert.equal(parseLazy(BASE, "chrome-extension://zzz/lazy.html#u=https://a.test"), null);
  assert.equal(entry({ url: BASE + "#u=javascript:alert(1)" }, BASE), null);
});
test("restore matching treats a pending tab as its real URL, occurrence by occurrence", () => {
  const { lazyURL } = TabfolioModel;
  const [a, b] = tabs(2);
  const live = [
    { id: 1, url: lazyURL(BASE, a) },
    { id: 2, url: b.url },
  ];
  assert.deepEqual(
    matchTabs([a, b, a], live, BASE).map((t) => t?.id),
    [1, 2, undefined],
  );
});
test("search matches title or host words without accents, across workspaces, closed ones included", () => {
  const { search } = TabfolioModel;
  const research = workspace("Research", [
    {
      url: "https://news.example/a/1",
      title: "Weekly Market Review",
      pinned: false,
      active: true,
    },
    {
      url: "https://github.com/x/y",
      title: "x/y: code",
      pinned: false,
      active: false,
    },
    {
      url: "https://docs.google.com/d/1",
      title: "Đà Nẵng – chuyến đi",
      pinned: false,
      active: false,
    },
  ]);
  const writing = workspace("Writing", [
    {
      url: "https://news.example/a/2",
      title: "Diffusion survey",
      pinned: false,
      active: true,
    },
  ]);
  assert.deepEqual(
    search([research, writing], "news.example").map((r) => r.space.name),
    ["Research", "Writing"],
  );
  assert.equal(search([research, writing], "da nang")[0].index, 2);
  assert.equal(search([research, writing], "WEEKLY review")[0].tab.title, "Weekly Market Review");
  assert.deepEqual(
    search([research, writing], "writing news").map((r) => r.space.name),
    ["Writing"],
  );
  assert.equal(search([research, writing], "   ").length, 0);
  // An emptied workspace is still searchable through its last layout with tabs.
  record(research, []);
  const [hit] = search([research], "github");
  assert.equal(hit.time, research.history[0].time);
  assert.equal(hit.index, 1);
});
test("v0.1 JSON backups still import", () => {
  const v01 = {
    format: "tabfolio/v1",
    spaces: [
      {
        id: "old",
        name: "Research",
        current: {
          time: 5,
          tabs: [{ url: "https://a.test/", title: "A", pinned: true, active: true }],
        },
        history: [{ time: 4, tabs: [] }],
        recovery: null,
      },
    ],
  };
  const [s] = readBackup(v01);
  assert.equal(s.current.tabs[0].pinned, true);
  assert.equal(s.history.length, 1);
});

test("the English and Vietnamese catalogs have the same keys and placeholders", () => {
  const load = (lang) =>
    JSON.parse(
      readFileSync(new URL("../src/_locales/" + lang + "/messages.json", import.meta.url), "utf8"),
    );
  const en = load("en"),
    vi = load("vi");
  assert.deepEqual(Object.keys(vi).sort(), Object.keys(en).sort());
  const marks = (m) => (m.message.match(/\$\d/g) || []).sort().join();
  for (const key of Object.keys(en)) assert.equal(marks(vi[key]), marks(en[key]), key);
});

test("content readers keep good data and drop the rest", () => {
  const c = readContent({
    description: "  About  ",
    section: "s1",
    archived: true,
    resources: [
      { title: "", items: [{ url: "https://x.example/a" }, { url: "javascript:alert(1)" }] },
    ],
    notes: [{ title: "N", notes: [{ title: "t", body: "b", updated: 5 }] }],
    tasks: [{ title: "Do it", list: "today", url: "file:///etc/passwd" }, { title: "" }],
    props: [
      { label: "Client", value: "ACME" },
      { label: "", value: "x" },
    ],
    junk: 1,
  });
  assert.equal(c.description, "About");
  assert.equal(c.archived, true);
  assert.equal(c.resources[0].title, "Resources");
  assert.deepEqual(
    c.resources[0].items.map((r) => [r.url, r.title]),
    [["https://x.example/a", "x.example"]],
  );
  assert.equal(c.notes[0].notes[0].updated, 5);
  assert.deepEqual(
    c.tasks.map((x) => [x.title, x.list, x.url]),
    [["Do it", "today", undefined]],
  );
  assert.deepEqual(c.props, [{ label: "Client", value: "ACME" }]);
  assert.equal("junk" in c, false);
});
test("applyContent replaces given fields and removes emptied ones", () => {
  const s = workspace("W");
  applyContent(s, { description: "d", tasks: [{ title: "a" }] });
  assert.equal(s.description, "d");
  applyContent(s, { description: "" });
  assert.equal("description" in s, false);
  assert.equal(s.tasks.length, 1);
});
test("templates copy tabs and content with fresh ids and open tasks only", () => {
  const s = workspace("Client A", [tab("https://a.example/", "A")], "teal");
  applyContent(s, {
    resources: [{ title: "Docs", items: [{ url: "https://d.example/" }] }],
    tasks: [
      { title: "Kickoff", done: false },
      { title: "Old", done: true },
    ],
    props: [{ label: "Client", value: "" }],
  });
  const tpl = templateOf(s, "Client");
  assert.deepEqual(
    tpl.tasks.map((x) => x.title),
    ["Kickoff"],
  );
  const made = fromTemplate(tpl, "Client B");
  assert.equal(made.name, "Client B");
  assert.equal(made.color, "teal");
  assert.equal(made.current.tabs[0].url, "https://a.example/");
  assert.notEqual(made.resources[0].id, s.resources[0].id);
  assert.notEqual(made.resources[0].items[0].id, s.resources[0].items[0].id);
  assert.notEqual(made.tasks[0].id, s.tasks[0].id);
});
test("content search finds resources, notes and tasks, and a leading kind filters", () => {
  const s = workspace("Thesis");
  applyContent(s, {
    resources: [
      { title: "Papers", items: [{ url: "https://arxiv.org/abs/1", title: "Đề xuất robot" }] },
    ],
    notes: [{ title: "Ideas", notes: [{ title: "", body: "robot arm calibration\nmore" }] }],
    tasks: [{ title: "Email robot lab" }],
  });
  const hits = searchContent([s], "de xuat");
  assert.deepEqual(
    hits.map((h) => h.kind),
    ["resource"],
  );
  assert.deepEqual(
    searchContent([s], "robot")
      .map((h) => h.kind)
      .sort(),
    ["note", "resource", "task"],
  );
  assert.equal(searchContent([s], "robot")[0].title.length > 0, true);
  assert.deepEqual(searchFilter("notes robot"), { kind: "note", rest: "robot" });
  assert.deepEqual(searchFilter("robot notes"), { kind: null, rest: "robot notes" });
});

test("generic page titles are recognised and replaced by the page's own", () => {
  const { genericTitles, isGenericTitle, betterTitle, improveTitles, vagueURLs, allPages, search } =
    TabfolioModel;
  const a = "https://chatgpt.com/c/aaa",
    b = "https://chatgpt.com/c/bbb",
    k1 = "https://www.kaggle.com/x",
    gh = "https://github.com/me/repo";
  // The site's name, its host, the address: generic even for a single page.
  assert.ok(isGenericTitle(a, "ChatGPT"));
  assert.ok(isGenericTitle(gh, "github.com"));
  assert.ok(isGenericTitle("https://www.facebook.com/groups/1", "Facebook"));
  assert.ok(isGenericTitle(a, a));
  assert.ok(!isGenericTitle(a, "Heap exploitation notes"));
  // One title on two pages of a site is generic too.
  const generic = genericTitles(["/a", "/b", "/c"].map((p) => tab(k1 + p, "Kaggle home")));
  assert.ok(isGenericTitle(k1, "Kaggle home", generic));
  assert.ok(!isGenericTitle(k1, "Kaggle home"));
  // Two chats may share a real title, and one chat may have two addresses: not generic.
  const twice = genericTitles([
    tab("https://chatgpt.com/c/6ac53225-aaaa", "Harness Research"),
    tab("https://chatgpt.com/g/g-p-1234abcd/c/6ac53225-aaaa", "Harness Research"),
    tab("https://chatgpt.com/c/7bd11111-bbbb", "Harness Research"),
  ]);
  assert.equal(twice.size, 0);
  // A known specific title wins over a generic one, never the other way round.
  assert.equal(betterTitle(a, "ChatGPT", "Heap exploitation notes"), "Heap exploitation notes");
  assert.equal(betterTitle(a, "Heap notes v2", "Heap exploitation notes"), "Heap notes v2");
  assert.equal(betterTitle(a, "Heap exploitation notes", "ChatGPT"), "Heap exploitation notes");
  // Saved workspaces get the page's title back in every version, and search finds it.
  const space = workspace("AI", [tab(a, "ChatGPT"), tab(b, "ChatGPT"), tab(gh, "me/repo")]);
  record(space, [tab(a, "ChatGPT"), tab(b, "ChatGPT")]);
  assert.deepEqual([...vagueURLs([space])].sort(), [a, b]);
  assert.equal(search([space], "heap").length, 0);
  assert.equal(search([space], "heap", 60, { [a]: "Heap exploitation notes" })[0].tab.url, a);
  assert.equal(improveTitles([space], { [a]: "Heap exploitation notes" }), 2);
  assert.ok(
    allPages([space])
      .filter((x) => x.url === a)
      .every((x) => x.title === "Heap exploitation notes"),
  );
  assert.equal(search([space], "heap")[0].tab.url, a);
  // The address counts too, below title hits.
  assert.equal(search([space], "c/bbb")[0].tab.url, b);
});

test("one page under two addresses, and titles from other workspaces", () => {
  const { pageKey, samePage, ownTitles, genericTitles, allPages } = TabfolioModel;
  const a = "https://chatgpt.com/c/6ac53225-35a0-4b1c-9d2e-0123456789ab",
    b = "https://chatgpt.com/g/g-p-6a6b4c21a94c-harness/c/6ac53225-35a0-4b1c-9d2e-0123456789ab";
  assert.equal(pageKey(a), "6ac53225-35a0-4b1c-9d2e-0123456789ab");
  assert.ok(samePage(a, b) && samePage(b, a));
  assert.ok(!samePage(a, "https://chatgpt.com/c/other-1234567890"));
  assert.ok(!samePage(a, "https://example.com/c/6ac53225-35a0-4b1c-9d2e-0123456789ab"));
  assert.ok(!samePage("https://chatgpt.com/", "https://chatgpt.com/c/x"));
  const one = workspace("One", [tab(a, "Harness Research")]),
    two = workspace("Two", [tab(a, "ChatGPT")]);
  const generic = genericTitles(allPages([one, two]));
  assert.deepEqual(ownTitles([one, two], generic), { [a]: "Harness Research" });
});

test("tab groups: read from live tabs, kept through records and backups, runs for display", () => {
  const { withGroups, groupRuns, readSnapshot, record } = TabfolioModel;
  const live = [
    { tab: { groupId: -1 }, entry: tab("https://a.test/", "A") },
    { tab: { groupId: 7 }, entry: tab("https://b.test/", "B") },
    { tab: { groupId: 7 }, entry: tab("https://c.test/", "C") },
    { tab: { groupId: 3 }, entry: tab("https://d.test/", "D") },
  ];
  const groups = [
    { id: 3, title: "RSS", color: "cyan", collapsed: true },
    { id: 7, title: "IJCAI", color: "red", collapsed: false },
  ];
  const g = withGroups(live, groups);
  // Groups are numbered by where their first tab appears, not by the browser's ids.
  assert.deepEqual(g.groups, [
    { title: "IJCAI", color: "red", collapsed: false },
    { title: "RSS", color: "cyan", collapsed: true },
  ]);
  assert.deepEqual(
    g.tabs.map((x) => x.group ?? null),
    [null, 0, 0, 1],
  );
  assert.deepEqual(
    [...groupRuns(g.tabs)],
    [
      [1, { group: 0, count: 2 }],
      [3, { group: 1, count: 1 }],
    ],
  );
  // A regroup alone is a change; the same tabs and groups are not.
  const space = workspace(
    "Conf",
    g.tabs.map((x) => tab(x.url, x.title)),
  );
  assert.ok(record(space, g.tabs, g.groups));
  assert.ok(
    !record(
      space,
      g.tabs.map((x) => ({ ...x })),
      g.groups.map((x) => ({ ...x })),
    ),
  );
  // Backups keep groups and drop what does not fit; old backups without groups still read.
  const back = readSnapshot(JSON.parse(JSON.stringify(space.current)));
  assert.deepEqual(back.groups, g.groups);
  const odd = readSnapshot({
    time: 1,
    tabs: [{ ...tab("https://a.test/", "A"), group: 5 }],
    groups: [{ title: 3, color: "violet" }],
  });
  assert.deepEqual(odd.groups, [{ title: "", color: "grey", collapsed: false }]);
  assert.equal(odd.tabs[0].group, undefined);
  assert.equal(readSnapshot({ time: 1, tabs: [tab("https://a.test/", "A")] }).groups, undefined);
});

test("groups left without tabs are dropped and the rest numbered again", () => {
  const { compactGroups, groupFrom } = TabfolioModel;
  const groups = [
    { title: "IJCAI", color: "red", collapsed: false },
    { title: "RSS", color: "cyan", collapsed: true },
    { title: "Old", color: "grey", collapsed: false },
  ];
  const tab = (url, group) => ({ url, title: url, pinned: false, active: false, group });
  // IJCAI's tabs left; RSS stays, Old is marked by no tab at all.
  const out = compactGroups([tab("a"), tab("d", 1), tab("e", 1), tab("f")], groups);
  assert.deepEqual(out.groups, [groups[1]]);
  assert.deepEqual(
    out.tabs.map((x) => x.group ?? null),
    [null, 0, 0, null],
  );
  assert.equal("group" in out.tabs[0], false, "an ungrouped tab carries no group field");
  // Order of first appearance decides the numbers; an index with no group is dropped.
  const swapped = compactGroups([tab("a", 1), tab("b", 0), tab("c", 7)], groups);
  assert.deepEqual(swapped.groups, [groups[1], groups[0]]);
  assert.deepEqual(
    swapped.tabs.map((x) => x.group ?? null),
    [0, 1, null],
  );
  assert.deepEqual(compactGroups([tab("a")]).groups, []);
  assert.deepEqual(groupFrom({ id: 3, title: "X".repeat(300), color: "nope", collapsed: true }), {
    title: "X".repeat(200),
    color: "grey",
    collapsed: true,
  });
});
