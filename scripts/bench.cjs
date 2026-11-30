// Measure opening a large saved workspace: page requests, timings and browser memory.
//
//   node scripts/bench.cjs [--extension dir] [--label name] [--reps 3] [--tabs 50] [--out file.json]
//
// Each run uses a fresh Chrome for Testing profile (headless). A workspace of N distinct loopback
// pages (*.localhost hosts) is imported from JSON, so preparing a run loads no page. Another saved
// 3-tab window with its manager tab is in front when the measurement starts. Pages are served
// with Cache-Control: no-store, so every load reaches the server.
const path = require("node:path"),
  fs = require("node:fs/promises"),
  { execFileSync } = require("node:child_process");
const H = require("../tests/harness.cjs");

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce(
      (a, v, i, all) =>
        v.startsWith("--") ? [...a, [v.slice(2), all[i + 1]]] : a,
      [],
    ),
);
const extension = path.resolve(
  args.extension || path.join(__dirname, "../extension"),
);
const label = args.label || path.basename(path.dirname(extension));
const reps = Number(args.reps || 3);
const N = Number(args.tabs || 50);
const SETTLE_MS = 2500;

// Resident memory of the test browser: the main process found by its profile directory, plus
// every descendant (renderers, GPU, utility, extension). RSS counts shared pages in each process,
// so the sum overstates the unique total; it is comparable between runs on the same machine.
function browserMemory(profile) {
  const rows = execFileSync("ps", ["-axww", "-o", "pid=,ppid=,rss=,command="], {
    encoding: "utf8",
  })
    .split("\n")
    .map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/))
    .filter(Boolean)
    .map(([, pid, ppid, rss, cmd]) => ({
      pid: +pid,
      ppid: +ppid,
      rss: +rss,
      cmd,
    }));
  const main = rows.find(
    (r) =>
      r.cmd.includes("--user-data-dir=" + profile) &&
      !r.cmd.includes("--type="),
  );
  if (!main) return null;
  const ids = new Set([main.pid]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const r of rows)
      if (!ids.has(r.pid) && ids.has(r.ppid)) {
        ids.add(r.pid);
        grew = true;
      }
  }
  const procs = rows.filter((r) => ids.has(r.pid));
  return {
    processes: procs.length,
    renderers: procs.filter((r) => r.cmd.includes("--type=renderer")).length,
    rssMB: Math.round(procs.reduce((n, r) => n + r.rss, 0) / 1024),
  };
}

async function quiet(server, ms = SETTLE_MS, max = 20000) {
  const start = Date.now();
  let last = server.log.length,
    since = Date.now();
  while (Date.now() - start < max) {
    await H.wait(100);
    if (server.log.length !== last) {
      last = server.log.length;
      since = Date.now();
    } else if (Date.now() - since >= ms) return;
  }
}

async function prepare(server) {
  const profile = await H.profileDir("bench");
  const run = await H.launch(profile, extension);
  const { context, worker, base } = run;
  const saved = () =>
    worker.evaluate(
      async () => (await chrome.storage.local.get("spaces")).spaces || [],
    );
  const otherWin = await H.openWindow(
    worker,
    ["a", "b", "c"].map((h) => server.url("other-" + h, "/", "Other " + h)),
  );
  const ui = await H.manager(context, worker, base, otherWin);
  await H.saveWindow(ui, "Other", 3, saved);
  const tabs = H.sites(server, N).map((p, i) => ({
    url: p.url,
    title: p.title,
    pinned: i < 2,
    active: i === 0,
  }));
  const backup = {
    format: "tabfolio/v1",
    spaces: [
      {
        name: "Large",
        current: { time: Date.now(), tabs },
        history: [],
        recovery: null,
      },
    ],
  };
  await ui.locator("#file").setInputFiles({
    name: "large.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await H.until(
    async () => (await saved()).length === 2,
    "import the workspace",
  );
  // Let the browser finish starting up before the baseline.
  await quiet(server, 1500);
  await H.wait(1500);
  server.reset();
  return { ...run, profile, ui, tabs, otherWin };
}

// Wait until a window contains all N saved URLs (loaded or pending).
async function windowComplete(worker, urls) {
  return worker.evaluate(async (urls) => {
    const lazy = chrome.runtime.getURL("lazy.html") + "#";
    const real = (t) => {
      const u = t.pendingUrl || t.url || "";
      return u.startsWith(lazy)
        ? new URLSearchParams(u.slice(lazy.length)).get("u")
        : u;
    };
    const want = new Set(urls);
    for (const w of await chrome.windows.getAll({ populate: true }))
      if (w.tabs.filter((t) => want.has(real(t))).length === urls.length)
        return true;
    return false;
  }, urls);
}

async function loadedTab(worker, url) {
  return worker.evaluate(
    async (url) =>
      (await chrome.tabs.query({})).some(
        (t) => t.url === url && t.status === "complete",
      ),
    url,
  );
}

async function scenario(server, name, act) {
  const r = await prepare(server);
  const before = browserMemory(r.profile);
  // The manager list: from reload until all N rows are on screen.
  let t = Date.now();
  await r.ui.reload();
  await r.ui.getByRole("button", { name: /Large/ }).click();
  await r.ui
    .locator("#content .row")
    .nth(N - 1)
    .waitFor();
  const listMs = Date.now() - t;
  const listRequests = server.pages().length;
  const out = await act(r);
  await quiet(server);
  await H.wait(3000);
  const after = browserMemory(r.profile);
  const result = {
    scenario: name,
    listMs,
    listRequests,
    ...out,
    pageRequests: server.pages().length,
    faviconRequests: server.log.filter((x) => x.favicon).length,
    memoryBefore: before,
    memoryAfter: after,
  };
  await r.context.close();
  await fs.rm(r.profile, { recursive: true, force: true });
  return result;
}

const timeTo = async (f, t0, note) => {
  await H.until(f, note, 60000);
  return Date.now() - t0;
};
const firstRequestMs = (server, t0) =>
  server.pages()[0] ? server.pages()[0].time - t0 : null;

async function openAll(r, button, server) {
  const urls = r.tabs.map((t) => t.url);
  const t0 = Date.now();
  await r.ui.getByRole("button", { name: button, exact: true }).click();
  const allTabsMs = await timeTo(
    () => windowComplete(r.worker, urls),
    t0,
    "all tabs in window",
  );
  const selectedLoadedMs = await timeTo(
    () => loadedTab(r.worker, urls[0]),
    t0,
    "selected page loaded",
  );
  return {
    allTabsMs,
    selectedLoadedMs,
    firstRequestMs: firstRequestMs(server, t0),
  };
}

async function openOne(r, server) {
  const target = r.tabs[35];
  const t0 = Date.now();
  await r.ui.locator("#search").fill("article 36");
  await r.ui.locator("#content .row").first().click();
  const selectedLoadedMs = await timeTo(
    () => loadedTab(r.worker, target.url),
    t0,
    "page loaded",
  );
  return { selectedLoadedMs, firstRequestMs: firstRequestMs(server, t0) };
}

(async () => {
  const server = await H.startServer();
  const manifest = JSON.parse(
    await fs.readFile(path.join(extension, "manifest.json"), "utf8"),
  );
  const plans = [
    [
      "open workspace (pending tabs)",
      (r) => openAll(r, "Open workspace", server),
    ],
    ["load all now", (r) => openAll(r, "Load all now", server)],
    ["search, open one page", (r) => openOne(r, server)],
  ];
  const results = [];
  try {
    for (let i = 0; i < reps; i++)
      for (const [name, act] of plans) {
        const res = await scenario(server, name, act);
        results.push({ rep: i + 1, ...res });
        console.log(JSON.stringify({ label, ...results.at(-1) }));
        server.reset();
      }
  } finally {
    await server.close();
  }
  const report = {
    label,
    version: manifest.version,
    tabs: N,
    when: new Date().toISOString(),
    browser:
      H.chromium.executablePath().split("/").slice(-4, -3)[0] ||
      "Chrome for Testing",
    results,
  };
  if (args.out)
    await fs.writeFile(args.out, JSON.stringify(report, null, 2) + "\n");
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
