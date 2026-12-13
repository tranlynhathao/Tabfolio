// Shared fixtures for the Chromium tests and the benchmark: a loopback server that records
// every request, and a disposable Chrome for Testing profile with the extension loaded.
const { chromium } = require("playwright");
const fs = require("node:fs/promises"),
  path = require("node:path"),
  os = require("node:os"),
  http = require("node:http");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(f, note, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await f()) return;
    await wait(40);
  }
  throw Error("Timed out: " + note);
}

// Distinct hosts under .localhost resolve to the loopback server and count as distinct sites,
// so each page gets its own renderer as it would on the web. `weightKB` pads each page.
async function startServer({ weightKB = 0 } = {}) {
  const log = [];
  const pad = weightKB
    ? "<p>" + "Tabfolio fixture text. ".repeat(Math.ceil((weightKB * 1024) / 23)) + "</p>"
    : "";
  const server = http.createServer((req, res) => {
    const host = (req.headers.host || "").split(":")[0];
    const favicon = req.url === "/favicon.ico";
    log.push({ time: Date.now(), host, path: req.url, favicon });
    if (favicon) {
      res.writeHead(404, { "Cache-Control": "no-store" });
      return res.end();
    }
    const title = decodeURIComponent(new URL(req.url, "http://x").searchParams.get("t") || host);
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(
      "<!doctype html><meta charset=utf-8><title>" +
        title.replace(/[<&]/g, "") +
        "</title><h1>" +
        title.replace(/[<&]/g, "") +
        "</h1>" +
        pad,
    );
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  return {
    port,
    log,
    url: (host, p, title) =>
      "http://" +
      host +
      ".localhost:" +
      port +
      p +
      (title ? "?t=" + encodeURIComponent(title) : ""),
    pages: () => log.filter((r) => !r.favicon),
    reset: () => log.splice(0),
    close: async () => {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    },
  };
}

// The 50-tab test workspace: articles, code, documents, videos and notes on distinct hosts.
function sites(server, n = 50) {
  const kinds = [
    ["news", (i) => "/story/" + i, (i) => "Article " + i + ": weekly review"],
    ["code", (i) => "/repo-" + i, (i) => "repo-" + i + ": source"],
    ["docs", (i) => "/d/" + i, (i) => "Document " + i],
    ["video", (i) => "/watch/" + i, (i) => "Video " + i],
    ["notes", (i) => "/n/" + i, (i) => "Notes " + i],
  ];
  return Array.from({ length: n }, (_, k) => {
    const i = k + 1;
    const [kind, p, t] = kinds[k % kinds.length];
    const host = kind + "-" + String(i).padStart(2, "0");
    return {
      url: server.url(host, p(i), t(i)),
      title: t(i),
      host: host + ".localhost",
    };
  });
}

// `realWindow`: the page is the window's own size (no emulated viewport), as in a real browser,
// for tests where the extension reads the tab's size.
// Chrome holds a profile through its SingletonLock link ("host-pid") until the browser process
// exits, which can be a while after context.close() returns. Starting again on the same profile
// before that timed out on CI, so wait for that process first.
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
};
async function released(profile, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const owner = await fs.readlink(path.join(profile, "SingletonLock")).catch(() => "");
    const pid = Number(owner.split("-").pop());
    if (!pid || !alive(pid)) return;
    await wait(100);
  }
  console.warn("profile still locked after " + ms / 1000 + " s: " + profile);
}

async function launch(profile, extension, { restore = false, downloads, realWindow = false } = {}) {
  const errors = [];
  await released(profile);
  // Real downloads into `downloads`, under the names the extension asks for. Playwright
  // otherwise saves every download under a random name in its own folder.
  if (downloads) {
    const prefs = path.join(profile, "Default", "Preferences");
    await fs.mkdir(path.dirname(prefs), { recursive: true });
    const old = JSON.parse(await fs.readFile(prefs, "utf8").catch(() => "{}"));
    old.download = { ...old.download, default_directory: downloads, prompt_for_download: false };
    await fs.writeFile(prefs, JSON.stringify(old));
  }
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: chromium.executablePath(),
    headless: true,
    viewport: realWindow ? null : { width: 1200, height: 800 },
    args: [
      ...(realWindow ? ["--window-size=1200,800"] : []),
      "--disable-extensions-except=" + extension,
      "--load-extension=" + extension,
      "--no-first-run",
      "--enable-unsafe-extension-debugging",
      "--lang=en-US",
      ...(restore ? ["--restore-last-session"] : []),
    ],
  });
  const watch = (p) => {
    p.on("pageerror", (e) => errors.push(p.url() + ": " + e.message));
    p.on("console", (m) => {
      if (m.type() === "error" && p.url().startsWith("chrome-extension:"))
        errors.push(p.url() + ": " + m.text());
    });
  };
  context.pages().forEach(watch);
  context.on("page", watch);
  if (downloads) {
    const page = context.pages()[0] || (await context.newPage());
    const cdp = await context.newCDPSession(page);
    await cdp.send("Browser.setDownloadBehavior", { behavior: "default" });
  }
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
  const base = worker.url().replace(/background\.js$/, "");
  return { context, worker, base, errors };
}

const profileDir = (name) => fs.mkdtemp(path.join(os.tmpdir(), "tabfolio-" + name + "-"));

// Open a window holding `pages` and wait until every page has loaded.
async function openWindow(worker, urls) {
  const windowId = await worker.evaluate(async (urls) => {
    const w = await chrome.windows.create({ url: urls[0] });
    for (const url of urls.slice(1))
      await chrome.tabs.create({ windowId: w.id, url, active: false });
    return w.id;
  }, urls);
  await until(
    () =>
      worker.evaluate(
        async ({ windowId, n }) => {
          const tabs = await chrome.tabs.query({ windowId });
          return tabs.length === n && tabs.every((t) => t.status === "complete");
        },
        { windowId, n: urls.length },
      ),
    "window loaded",
    60000,
  );
  return windowId;
}

// Open the manager tab in a window (as the toolbar button does) and return its page.
async function manager(context, worker, base, windowId) {
  const known = new Set(context.pages());
  await worker.evaluate(
    async ({ windowId, url }) => {
      const tabs = await chrome.tabs.query({ windowId });
      const m = tabs.find((t) => t.url.split("#")[0] === url);
      if (m) await chrome.tabs.update(m.id, { active: true });
      else await chrome.tabs.create({ windowId, url, active: true });
    },
    { windowId, url: base + "workspace.html" },
  );
  let page;
  await until(async () => {
    const tabUrl = await worker.evaluate(
      async ({ windowId, url }) =>
        (await chrome.tabs.query({ windowId })).find((t) => t.url.startsWith(url))?.url,
      { windowId, url: base + "workspace.html" },
    );
    const same = context.pages().filter((p) => p.url() === tabUrl);
    page = same.find((p) => !known.has(p)) || same[same.length - 1];
    return !!page;
  }, "manager page");
  await page.waitForLoadState();
  return page;
}

async function saveWindow(ui, name, expected, saved) {
  await ui.getByRole("button", { name: "Save this window" }).click();
  await ui.getByLabel("Workspace name").fill(name);
  await ui.getByRole("button", { name: "Save workspace" }).click();
  await until(
    async () => (await saved()).find((s) => s.name === name)?.current.tabs.length === expected,
    "save " + name,
  );
}

module.exports = {
  chromium,
  wait,
  until,
  startServer,
  sites,
  launch,
  released,
  profileDir,
  openWindow,
  manager,
  saveWindow,
};
