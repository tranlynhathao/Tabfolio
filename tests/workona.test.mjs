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
test("detects a Workona export and converts spaces, resources and colours", () => {
  assert.equal(isWorkonaExport(sample), true);
  assert.equal(isWorkonaExport({ format: "tabfolio/v1", spaces: [] }), false);
  const out = fromWorkona(sample);
  assert.deepEqual(
    out.spaces.map((s) => s.name),
    ["HCMUS"],
  );
  const tabs = out.spaces[0].current.tabs;
  assert.deepEqual(
    tabs.map((t) => t.url),
    ["https://a.example/x", "https://b.example/", "https://r.example/"],
  );
  assert.equal(tabs[1].title, "b.example");
  assert.equal(out.spaces[0].color, "purple");
  assert.equal(readBackup(out).length, 1);
});
test("archived spaces are included only on request and resources can be skipped", () => {
  assert.deepEqual(
    fromWorkona(sample, { archive: true }).spaces.map((s) => s.name),
    ["HCMUS", "Archive / Old"],
  );
  assert.equal(fromWorkona(sample, { resources: "skip" }).spaces[0].current.tabs.length, 2);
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
