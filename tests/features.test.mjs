// Workona-style helpers: Markdown notes, resources following their page's title, due dates,
// sites that never sleep and the loaded-tab limit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { markdown, toggleCheck, inline } from "../src/markdown.ts";
import {
  dueState,
  onSites,
  overLimit,
  readSites,
  readTasks,
  readResources,
  renameResources,
  workspace,
} from "../src/model.ts";

test("markdown: headings, lists with check boxes, quotes, code and rules", () => {
  const blocks = markdown(
    "# Plan\n\nSome **bold** and *it* text\n- [ ] one\n- [x] two\n1. first\n> quoted\n```\ncode <b>\n```\n---",
  );
  assert.deepEqual(
    blocks.map((b) => b.t),
    ["h", "p", "ul", "ol", "quote", "pre", "hr"],
  );
  assert.deepEqual(
    blocks[2].items.map((x) => x.check),
    [false, true],
  );
  assert.equal(blocks[5].v, "code <b>");
  assert.deepEqual(
    blocks[1].c.map((x) => x.t),
    ["text", "b", "text", "i", "text"],
  );
});

test("markdown links: web and mail only; bare addresses become links; snake_case stays text", () => {
  assert.deepEqual(
    inline("[x](javascript:alert(1))").map((x) => x.t),
    ["text"],
  );
  assert.equal(inline("[docs](https://a.example/d)")[0].href, "https://a.example/d");
  const bare = inline("see https://a.example/x.");
  assert.equal(bare[1].href, "https://a.example/x");
  assert.deepEqual(
    inline("snake_case_name").map((x) => x.t),
    ["text"],
  );
});

test("ticking a box changes only that box in the source", () => {
  const src = "- [ ] a\n- [ ] b\n* [x] c";
  assert.equal(toggleCheck(src, 1), "- [ ] a\n- [x] b\n* [x] c");
  assert.equal(toggleCheck(src, 2), "- [ ] a\n- [ ] b\n* [ ] c");
});

test("resources follow the page title unless named by hand; unread counters are dropped", () => {
  const s = workspace("A");
  s.resources = readResources([
    {
      title: "Docs",
      items: [
        { url: "https://a.example/", title: "Old" },
        { url: "https://a.example/", title: "Mine", custom: true },
        { url: "https://b.example/", title: "Other" },
      ],
    },
  ]);
  assert.equal(renameResources([s], "https://a.example/", "(12) Inbox"), true);
  assert.deepEqual(
    s.resources[0].items.map((r) => r.title),
    ["Inbox", "Mine", "Other"],
  );
  assert.equal(renameResources([s], "https://a.example/", "Inbox"), false);
});

test("due dates: overdue, today, later; tasks keep due date and details", () => {
  assert.equal(dueState("2026-12-01", "2026-12-03"), "overdue");
  assert.equal(dueState("2026-12-03", "2026-12-03"), "today");
  assert.equal(dueState("2026-12-09", "2026-12-03"), null);
  const [task] = readTasks([{ title: "x", due: "2026-12-09", note: "details" }]);
  assert.equal(task.due, "2026-12-09");
  assert.equal(task.note, "details");
  assert.equal(readTasks([{ title: "x", due: "next week" }])[0].due, undefined);
});

test("never-suspend sites: typed lists are cleaned, subdomains match", () => {
  assert.deepEqual(
    readSites("https://www.YouTube.com/watch?v=1\nmail.google.com, bad, mail.google.com"),
    ["youtube.com", "mail.google.com"],
  );
  assert.ok(onSites("https://m.youtube.com/x", ["youtube.com"]));
  assert.ok(!onSites("https://notyoutube.com/", ["youtube.com"]));
});

test("loaded-tab limit: least recently used first, kept tabs never chosen", () => {
  const tabs = [1, 2, 3, 4, 5].map((id) => ({ id, lastAccessed: id * 10 }));
  assert.deepEqual(
    overLimit(tabs, 3, (x) => x.id === 1).map((x) => x.id),
    [2, 3],
  );
  assert.deepEqual(
    overLimit(tabs, 0, () => false),
    [],
  );
  assert.deepEqual(
    overLimit(tabs, 10, () => false),
    [],
  );
});
