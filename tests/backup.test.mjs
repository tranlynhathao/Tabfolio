// Automatic backups: which files are written when, what they hold, and that a backup reads back.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  backupBody,
  backupFiles,
  backupKey,
  readWindows,
  tabTotal,
  LATEST,
} from "../src/backup.ts";
import { readBackup, workspace } from "../src/model.ts";

const tab = (host, title = host) => ({
  url: "https://" + host + "/",
  title,
  pinned: false,
  active: false,
});
const content = () => ({
  spaces: [workspace("Nghiên cứu", [tab("a.example"), tab("b.example", "Trang <b> & “ý”")])],
  sections: [],
  templates: [],
  tasks: [],
  windows: [{ tabs: [tab("c.example"), tab("d.example")] }],
});
const text = { window: (n) => "Unsaved window " + n, readme: "read me" };

test("the first backup writes every file; later ones only the latest JSON until the hour or day turns", () => {
  const at = new Date(2026, 11, 2, 14, 30);
  const first = backupFiles(content(), at, undefined, text).map((f) => f.path);
  assert.deepEqual(first, [
    "Tabfolio backups/hourly/Tabfolio-hour-14.json",
    "Tabfolio backups/daily/Tabfolio-day-02.json",
    "Tabfolio backups/README.txt",
    LATEST,
    "Tabfolio backups/Tabfolio-latest.html",
  ]);
  const last = { hour: "2026-12-02T14", day: "2026-12-02" };
  assert.deepEqual(
    backupFiles(content(), new Date(2026, 11, 2, 14, 59), last, text).map((f) => f.path),
    [LATEST],
  );
  assert.deepEqual(
    backupFiles(content(), new Date(2026, 11, 2, 15, 0), last, text).map((f) => f.path)[0],
    "Tabfolio backups/hourly/Tabfolio-hour-15.json",
  );
  const nextDay = backupFiles(content(), new Date(2026, 11, 3, 0, 5), last, text).map(
    (f) => f.path,
  );
  assert.ok(nextDay.includes("Tabfolio backups/daily/Tabfolio-day-03.json"));
  assert.ok(nextDay.includes("Tabfolio backups/hourly/Tabfolio-hour-00.json"));
});

test("the JSON reads back as a Tabfolio backup with its unsaved windows", () => {
  const c = content();
  const [json] = backupFiles(c, new Date(), undefined, text).filter((f) => f.path === LATEST);
  const data = JSON.parse(json.text);
  assert.equal(readBackup(data)[0].name, "Nghiên cứu");
  assert.equal(readBackup(data)[0].current.tabs.length, 2);
  assert.deepEqual(
    readWindows(data).map((w) => w.map((x) => x.url)),
    [["https://c.example/", "https://d.example/"]],
  );
  assert.ok(!Number.isNaN(Date.parse(data.created)));
  assert.equal(tabTotal(c), 4);
});

test("the HTML lists workspaces and unsaved windows as bookmark folders, escaped", () => {
  const html = backupFiles(content(), new Date(), undefined, text).find((f) =>
    f.path.endsWith(".html"),
  ).text;
  assert.match(html, /<H3>Nghiên cứu<\/H3>/);
  assert.match(html, /<H3>Unsaved window 1<\/H3>/);
  assert.match(html, /HREF="https:\/\/d\.example\/"/);
  assert.match(html, /Trang &lt;b&gt; &amp; “ý”/);
});

test("the change check ignores the time", () => {
  const c = content();
  const before = backupBody(c);
  backupFiles(c, new Date(2030, 0, 1), undefined, text);
  assert.equal(backupBody(c), before);
  c.windows[0].tabs.pop();
  assert.notEqual(backupBody(c), before);
});

test("a backup is due when pages or content change, not when tabs are switched or renamed", () => {
  const c = content();
  const key = backupKey(c);
  c.spaces[0].current.tabs[1].active = true;
  c.windows[0].tabs[0].title = "(3) Inbox";
  c.spaces[0].history = [{ time: 1, tabs: [] }];
  assert.equal(backupKey(c), key);
  c.windows[0].tabs[0].pinned = true;
  assert.notEqual(backupKey(c), key);
  const d = content();
  d.spaces[0].current.tabs.push(tab("e.example"));
  assert.notEqual(backupKey(d), key);
  const n = content();
  n.spaces[0].notes = [{ id: "n", title: "", notes: [{ id: "x", title: "", body: "hi" }] }];
  assert.notEqual(backupKey(n), key);
});

test("unsaved windows: bad tabs are refused, empty windows dropped, missing field is fine", () => {
  assert.deepEqual(readWindows({}), []);
  assert.deepEqual(readWindows({ windows: [{ tabs: [] }] }), []);
  assert.throws(() =>
    readWindows({ windows: [{ tabs: [{ url: "javascript:alert(1)", title: "x" }] }] }),
  );
});
