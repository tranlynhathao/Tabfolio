// The backup helper (native/tabfolio_backup.py) speaks Chrome's native messaging protocol and
// writes only inside its folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const host = path.resolve(import.meta.dirname, "../native/tabfolio_backup.py");
function call(message, dir) {
  const body = Buffer.from(JSON.stringify(message));
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length);
  const r = spawnSync("python3", ["-I", host], {
    input: Buffer.concat([head, body]),
    env: { ...process.env, TABFOLIO_BACKUP_DIR: dir },
  });
  assert.equal(r.status, 0, r.stderr.toString());
  const size = r.stdout.readUInt32LE(0);
  assert.equal(r.stdout.length, 4 + size);
  assert.ok(size < 1024 * 1024, "a reply to the browser stays under 1 MB");
  return JSON.parse(r.stdout.subarray(4).toString());
}
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), "tabfolio-helper-"));

test("ping names the folder; write creates the files, sub-folders included, in UTF-8", () => {
  const dir = temp();
  assert.deepEqual(call({ op: "ping" }, dir), { ok: true, dir, version: 1 });
  const text = "Tiếng Việt ✓ " + "x".repeat(200000);
  const r = call(
    {
      op: "write",
      files: [
        { path: "Tabfolio-latest.json", text },
        { path: "hourly/Tabfolio-hour-09.json", text: "{}" },
      ],
    },
    dir,
  );
  assert.deepEqual(r, { ok: true, dir, written: 2 });
  assert.equal(fs.readFileSync(path.join(dir, "Tabfolio-latest.json"), "utf8"), text);
  assert.equal(fs.readFileSync(path.join(dir, "hourly/Tabfolio-hour-09.json"), "utf8"), "{}");
  // Rewriting replaces the file and leaves no temporary file behind.
  call({ op: "write", files: [{ path: "Tabfolio-latest.json", text: "new" }] }, dir);
  assert.equal(fs.readFileSync(path.join(dir, "Tabfolio-latest.json"), "utf8"), "new");
  assert.deepEqual(fs.readdirSync(dir).sort(), ["Tabfolio-latest.json", "hourly"]);
});

test("paths that could leave the folder, and unknown ops, are refused with nothing written", () => {
  const dir = temp();
  for (const p of ["../x.json", "/etc/x", "a/../../x", ".hidden", "a/b/c/d", "", "x\\..\\y"]) {
    const r = call(
      {
        op: "write",
        files: [
          { path: "ok.json", text: "1" },
          { path: p, text: "2" },
        ],
      },
      dir,
    );
    assert.equal(r.ok, false, p);
  }
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(call({ op: "delete" }, dir).ok, false);
});

test("info and read: the latest backup comes back in parts under 1 MB each, intact", () => {
  const dir = temp();
  assert.equal(call({ op: "info" }, dir).latest, null);
  // Characters that JSON escapes or that take several bytes, past several parts.
  const text = JSON.stringify({ t: 'Tiếng Việt "quoted" \\ ✓ 😀\n'.repeat(30000) });
  call({ op: "write", files: [{ path: "Tabfolio-latest.json", text }] }, dir);
  const info = call({ op: "info" }, dir).latest;
  assert.equal(info.size, Buffer.byteLength(text));
  let got = "";
  let offset = 0;
  let parts = 0;
  while (offset !== null) {
    const r = call({ op: "read", path: "Tabfolio-latest.json", offset }, dir);
    assert.equal(r.ok, true);
    got += r.text;
    offset = r.next;
    parts++;
  }
  assert.ok(parts > 1);
  assert.equal(got, text);
  for (const path of ["../x.json", "README.txt", "hourly/../../x.json"])
    assert.equal(call({ op: "read", path, offset: 0 }, dir).ok, false, path);
});
