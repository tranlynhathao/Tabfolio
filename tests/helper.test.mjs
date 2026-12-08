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

// The agent inbox: native/tabfolio_agent.py leaves commands, the helper hands each to Tabfolio
// once and stores its result.
const agentCli = path.resolve(import.meta.dirname, "../native/tabfolio_agent.py");
function agentCall(message, dir) {
  const body = Buffer.from(JSON.stringify(message));
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length);
  const r = spawnSync("python3", ["-I", host], {
    input: Buffer.concat([head, body]),
    env: { ...process.env, TABFOLIO_AGENT_DIR: dir, TABFOLIO_BACKUP_DIR: temp() },
  });
  assert.equal(r.status, 0, r.stderr.toString());
  return JSON.parse(r.stdout.subarray(4).toString());
}
const agent = (args, dir) =>
  spawnSync("python3", ["-I", agentCli, ...args], {
    env: { ...process.env, TABFOLIO_AGENT_DIR: dir },
  });

test("agent inbox: off until its folder exists, then each command is handed over once", () => {
  const dir = path.join(temp(), "agent");
  assert.deepEqual(agentCall({ op: "agent-take" }, dir), {
    ok: true,
    enabled: false,
    commands: [],
  });
  assert.equal(fs.existsSync(dir), false, "taking from an inbox that is off creates nothing");

  const sent = agent(
    [
      "--no-wait",
      "group",
      "--workspace",
      "AIMA",
      "--title",
      "6 Gastro",
      "--color",
      "purple",
      "--reuse",
      "Gastroenterology",
      "Chat=https://chat.example/c/1?x=1",
      "https://site.example/p",
    ],
    dir,
  );
  assert.equal(sent.status, 0, sent.stderr.toString());
  const [id] = JSON.parse(sent.stdout).ids;
  assert.equal(agent(["--no-wait", "windows"], dir).status, 0);
  fs.writeFileSync(path.join(dir, "inbox", "bad.json"), "{not json");
  fs.writeFileSync(path.join(dir, "inbox", "..x.json"), "{}"); // Not a command name: ignored.

  const taken = agentCall({ op: "agent-take" }, dir);
  assert.equal(taken.enabled, true);
  assert.deepEqual(
    taken.commands.map((c) => c.op),
    ["group", "windows"],
  );
  assert.deepEqual(taken.commands[0], {
    op: "group",
    id,
    workspace: "AIMA",
    title: "6 Gastro",
    color: "purple",
    reuse: ["Gastroenterology"],
    collapsed: true,
    tabs: [
      { url: "https://chat.example/c/1?x=1", title: "Chat" },
      { url: "https://site.example/p" },
    ],
  });
  // The unreadable command is answered at once; nothing is handed over twice.
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "done", "bad.json"), "utf8")).ok, false);
  assert.deepEqual(agentCall({ op: "agent-take" }, dir).commands, []);

  assert.deepEqual(
    agentCall({ op: "agent-done", results: [{ id, ok: true, value: { opened: 2 } }] }, dir),
    {
      ok: true,
      written: 1,
    },
  );
  assert.equal(fs.existsSync(path.join(dir, "taken", id + ".json")), false);
  for (const bad of ["../x", "", "a/b"])
    assert.equal(
      agentCall({ op: "agent-done", results: [{ id: bad, ok: true }] }, dir).ok,
      false,
      bad,
    );
});

test("agent command: waits for the result, and withdraws a command nobody takes", () => {
  const dir = path.join(temp(), "agent");
  // A stand-in for Tabfolio takes the command (as agent-take does) and answers it.
  const answer = spawnSync(
    "sh",
    [
      "-c",
      'python3 -I "$0" --timeout 20 windows & sleep 1; f=$(ls "$1/inbox"); ' +
        'mkdir -p "$1/taken" "$1/done"; mv "$1/inbox/$f" "$1/taken/$f"; ' +
        'printf \'{"id":"%s","ok":true,"value":[]}\' "${f%.json}" > "$1/done/.t"; ' +
        'mv "$1/done/.t" "$1/done/$f"; wait',
      agentCli,
      dir,
    ],
    { env: { ...process.env, TABFOLIO_AGENT_DIR: dir } },
  );
  assert.equal(answer.status, 0, answer.stderr.toString());
  assert.deepEqual(JSON.parse(answer.stdout), {
    id: JSON.parse(answer.stdout).id,
    ok: true,
    value: [],
  });
  assert.deepEqual(fs.readdirSync(path.join(dir, "done")), [], "the result is collected");

  const late = agent(["--timeout", "1", "windows"], dir);
  assert.equal(late.status !== 0, true);
  assert.match(late.stderr.toString(), /did not pick the command up/);
  assert.deepEqual(fs.readdirSync(path.join(dir, "inbox")), [], "the command was withdrawn");
  assert.equal(agent(["group", "--title", "x", "file:///etc/passwd"], dir).status, 2);
  assert.equal(agent(["off"], dir).status, 0);
  assert.equal(fs.existsSync(dir), false);
});
