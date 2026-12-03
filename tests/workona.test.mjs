import test from "node:test";
import assert from "node:assert/strict";
import { fromWorkona, isWorkonaExport } from "../src/workona.ts";
import { readBackup, workspace, COLORS, suggestLinks } from "../src/model.ts";

const sample = {
  Workspaces: [
    {
      title: "Ungrouped",
      workspaces: [
        {
          title: "HCMUS",
          color: "purple",
          tabs: [
            { title: "A", url: "https://a.example/x" },
            { title: "", url: "https://b.example/" },
            { title: "bad", url: "chrome://extensions" },
            { title: "A again", url: "https://a.example/x" },
          ],
          resources: [
            {
              title: "Links",
              resources: [{ title: "R", url: "https://r.example/", description: "" }],
            },
          ],
        },
        { title: "Empty", tabs: [], resources: {} },
      ],
    },
  ],
  "Archived Workspaces": [
    { title: "Old", tabs: [{ title: "O", url: "https://old.example/" }], resources: [] },
  ],
};
test("detects a Workona export and converts spaces, resource sections and colours", () => {
  assert.equal(isWorkonaExport(sample), true);
  assert.equal(isWorkonaExport({ format: "tabfolio/v1", spaces: [] }), false);
  const out = fromWorkona(sample, { archive: false });
  assert.deepEqual(
    out.spaces.map((s) => s.name),
    ["HCMUS"],
  );
  const tabs = out.spaces[0].current.tabs;
  assert.deepEqual(
    tabs.map((t) => t.url),
    ["https://a.example/x", "https://b.example/"],
  );
  assert.equal(tabs[1].title, "b.example");
  assert.equal(out.spaces[0].color, "purple");
  assert.deepEqual(
    out.spaces[0].resources.map((r) => [r.title, r.items.map((i) => i.url)]),
    [["Links", ["https://r.example/"]]],
  );
  const [back] = readBackup(out);
  assert.equal(back.resources[0].items[0].title, "R");
});
test("archived spaces stay archived, demo spaces are skipped, resources can merge or skip", () => {
  const demo = {
    ...sample,
    "Archived Workspaces": [
      ...sample["Archived Workspaces"],
      { title: "Team Meeting", tabs: [{ title: "D", url: "https://workona.com/example/?t=D" }] },
    ],
  };
  const out = fromWorkona(demo);
  assert.deepEqual(
    out.spaces.map((s) => [s.name, !!s.archived]),
    [
      ["HCMUS", false],
      ["Old", true],
    ],
  );
  assert.equal(fromWorkona(sample, { resources: "skip" }).spaces[0].resources, undefined);
  assert.deepEqual(
    fromWorkona(sample, { resources: "merge" }).spaces[0].current.tabs.map((t) => t.url),
    ["https://a.example/x", "https://b.example/", "https://r.example/"],
  );
});
test("groups become sections; notes, tasks and My Tasks come across", () => {
  const out = fromWorkona({
    Workspaces: [
      {
        title: "Research",
        workspaces: [
          {
            title: "Thesis",
            tabs: [],
            resources: [],
            notes: [
              { title: "Ideas", notes: [{ title: "One", content: "first idea" }] },
              { title: "", text: "loose note" },
            ],
            tasks: [
              { title: "Draft intro", completed: false },
              { name: "Read paper", done: true },
            ],
          },
        ],
      },
    ],
    "My Tasks": { Today: [{ title: "Email advisor" }], Soon: [{ title: "Book room" }] },
  });
  assert.deepEqual(
    out.sections.map((s) => s.name),
    ["Research"],
  );
  const [thesis] = out.spaces;
  assert.equal(thesis.section, out.sections[0].id);
  assert.deepEqual(
    thesis.notes.map((s) => [s.title, s.notes.map((n) => n.body)]),
    [
      ["Notes", ["loose note"]],
      ["Ideas", ["first idea"]],
    ],
  );
  assert.deepEqual(
    thesis.tasks.map((x) => [x.title, x.done]),
    [
      ["Draft intro", false],
      ["Read paper", true],
    ],
  );
  assert.deepEqual(
    out.tasks.map((x) => [x.title, x.list]),
    [
      ["Email advisor", "today"],
      ["Book room", "soon"],
    ],
  );
});
test("a workspace keeps a known colour and drops unknown ones through a backup", () => {
  assert.equal(workspace("X", [], "teal").color, "teal");
  assert.equal(workspace("X", [], "pink").color, undefined);
  assert.equal(COLORS.length, 8);
  const backup = {
    format: "tabfolio/v1",
    spaces: [{ ...workspace("Y", [], "red"), color: "lime" }],
  };
  assert.equal(readBackup(backup)[0].color, undefined);
});

test("window matching pairs each unsaved window with the workspace sharing most pages", () => {
  const url = (n) => "https://site" + n + ".example/";
  const hcmus = workspace(
    "HCMUS",
    Array.from({ length: 10 }, (_, i) => ({
      url: url(i),
      title: "t",
      pinned: false,
      active: false,
    })),
  );
  const thesis = workspace(
    "THESIS",
    Array.from({ length: 6 }, (_, i) => ({
      url: url(100 + i),
      title: "t",
      pinned: false,
      active: false,
    })),
  );
  const small = workspace("Small", [
    { url: url(0), title: "t", pinned: false, active: false },
    { url: url(1), title: "t", pinned: false, active: false },
  ]);
  const big = workspace(
    "Big",
    Array.from({ length: 10 }, (_, i) => ({
      url: url(200 + i),
      title: "t",
      pinned: false,
      active: false,
    })),
  );
  const windows = [
    {
      windowId: 1,
      urls: [
        url(0),
        url(1),
        url(2),
        url(3),
        url(4),
        url(5),
        url(6),
        url(7),
        url(8),
        url(9),
        url(500),
      ],
    },
    { windowId: 2, urls: [url(100), url(101), url(102), url(103), url(999)] },
    { windowId: 3, urls: [url(0), url(1)] },
    { windowId: 4, urls: [] },
    // Six of Big's ten pages among twenty new tabs: still Big, by the 60% rule.
    {
      windowId: 5,
      urls: [
        ...Array.from({ length: 6 }, (_, i) => url(200 + i)),
        ...Array.from({ length: 20 }, (_, i) => url(300 + i)),
      ],
    },
    // Three of Thesis's six pages among twenty new tabs: too weak either way.
    {
      windowId: 6,
      urls: [url(100), url(101), url(102), ...Array.from({ length: 20 }, (_, i) => url(400 + i))],
    },
  ];
  const names = new Map([
    [hcmus.id, "HCMUS"],
    [thesis.id, "THESIS"],
    [small.id, "Small"],
    [big.id, "Big"],
  ]);
  const links = suggestLinks([hcmus, thesis, small, big], windows);
  assert.deepEqual(
    links.map((l) => [l.windowId, names.get(l.spaceId), l.shared, l.total]),
    [
      [1, "HCMUS", 10, 10],
      [2, "THESIS", 4, 6],
      [5, "Big", 6, 10],
    ],
  );
  assert.deepEqual(suggestLinks([hcmus], [{ windowId: 9, urls: [url(0), url(1)] }]), []);
});

test("a Workona window suggests its workspace name from Workona's own tab", async () => {
  const { workonaName } = await import("../src/workona.ts");
  const page = { url: "https://example.com/", title: "Example" };
  assert.equal(
    workonaName([{ url: "https://workona.com/0/abc", title: "X research | Workona" }, page]),
    "X research",
  );
  assert.equal(
    workonaName([page, { url: "https://workona.com/0/abc", title: "Thesis – Workona" }]),
    "Thesis",
  );
  assert.equal(workonaName([{ url: "https://workona.com/0/abc", title: "Đồ án" }]), "Đồ án");
  assert.equal(workonaName([{ url: "https://workona.com/0/abc", title: "Workona" }]), null);
  assert.equal(workonaName([{ url: "https://notworkona.com/", title: "Fake | Workona" }]), null);
  assert.equal(workonaName([page]), null);
});
