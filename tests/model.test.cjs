const test = require("node:test"),
  assert = require("node:assert/strict");
require("../extension/model.js");
const {
  workspace,
  record,
  versions,
  matchTabs,
  readBackup,
  FORMAT,
  webURL,
  bookmarkHTML,
} = globalThis.TabfolioModel;
const tabs = (n) =>
  Array.from({ length: n }, (_, i) => ({
    url: "https://example.test/" + i,
    title: "Page " + i,
    pinned: i === 0,
    active: i === 0,
  }));
test("a burst of 70 tab closures retains the complete set and bounded history", () => {
  const s = workspace("Study", tabs(70));
  for (let i = 69; i >= 0; i--) record(s, tabs(i));
  assert.equal(s.current.tabs.length, 0);
  assert.equal(s.history.length, 30);
  assert(versions(s).some((v) => v.tabs.length === 70));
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
  for (const u of [
    "javascript:alert(1)",
    "file:///tmp/x",
    "https://me:secret@example.test",
  ])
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
  const { entry } = globalThis.TabfolioModel;
  assert.equal(entry({ url: "https://workona.com/0/example/space/" }), null);
  assert.equal(entry({ url: "https://example.test", incognito: true }), null);
  assert.equal(
    entry({ url: "https://workona.com/help/" }).url,
    "https://workona.com/help/",
  );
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
  assert.equal(
    globalThis.TabfolioModel.backupSignature(s),
    globalThis.TabfolioModel.backupSignature(copy),
  );
});

const BASE = "chrome-extension://abc/lazy.html";
test("a pending tab is saved with its real URL and title, never the placeholder", () => {
  const { lazyURL, parseLazy, entry, realURL } = globalThis.TabfolioModel;
  const saved = {
    url: "https://example.org/read/1?x=1&y=2#sec",
    title: "Notes & links",
  };
  const lazy = lazyURL(BASE, saved);
  assert(lazy.startsWith(BASE + "#"));
  assert.deepEqual(parseLazy(BASE, lazy), saved);
  assert.deepEqual(
    entry({ url: lazy, title: "whatever", pinned: true }, BASE),
    {
      ...saved,
      pinned: true,
      active: false,
    },
  );
  assert.equal(realURL({ url: lazy }, BASE), saved.url);
  // Another extension's page, or a placeholder carrying a script URL, is not a tab to save.
  assert.equal(
    parseLazy(BASE, "chrome-extension://zzz/lazy.html#u=https://a.test"),
    null,
  );
  assert.equal(entry({ url: BASE + "#u=javascript:alert(1)" }, BASE), null);
});
test("restore matching treats a pending tab as its real URL, occurrence by occurrence", () => {
  const { lazyURL } = globalThis.TabfolioModel;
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
  const { search } = globalThis.TabfolioModel;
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
  assert.equal(
    search([research, writing], "WEEKLY review")[0].tab.title,
    "Weekly Market Review",
  );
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
          tabs: [
            { url: "https://a.test/", title: "A", pinned: true, active: true },
          ],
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
    require("../extension/_locales/" + lang + "/messages.json");
  const en = load("en"),
    vi = load("vi");
  assert.deepEqual(Object.keys(vi).sort(), Object.keys(en).sort());
  const marks = (m) => (m.message.match(/\$\d/g) || []).sort().join();
  for (const key of Object.keys(en))
    assert.equal(marks(vi[key]), marks(en[key]), key);
});
