// Install, remove or check the Tabfolio backup helper (a native messaging host). With it,
// Tabfolio writes its backup files in the background, with no download, dialog or notification.
//
//   npm run helper -- install --id <extension id> [--dir <backup folder>] [--browser brave|chrome|chromium|edge]
//   npm run helper -- uninstall
//   npm run helper -- status
//
// The extension id is shown in Tabfolio's settings (and at brave://extensions or
// chrome://extensions). --hosts-dir writes the host manifest to one folder instead of the
// browsers' own, and --helper-home puts the helper elsewhere (both used by the tests).
// --agent-dir moves the agent inbox (see native/tabfolio_agent.py) to another folder.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HOST = "com.tabfolio.backup";
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const home = os.homedir();
const mac = process.platform === "darwin";
const defaultHome = mac
  ? path.join(home, "Library/Application Support/Tabfolio/helper")
  : path.join(home, ".local/share/tabfolio/helper");
const BROWSERS = mac
  ? {
      brave: "Library/Application Support/BraveSoftware/Brave-Browser",
      chrome: "Library/Application Support/Google/Chrome",
      chromium: "Library/Application Support/Chromium",
      edge: "Library/Application Support/Microsoft Edge",
    }
  : {
      brave: ".config/BraveSoftware/Brave-Browser",
      chrome: ".config/google-chrome",
      chromium: ".config/chromium",
      edge: ".config/microsoft-edge",
    };

function args() {
  const [command, ...rest] = process.argv.slice(2);
  const opts = { command, browsers: [] };
  for (let i = 0; i < rest.length; i++) {
    const key = rest[i].replace(/^--/, "");
    const value = rest[++i];
    if (value === undefined) throw Error("--" + key + " needs a value");
    if (key === "browser") opts.browsers.push(value);
    else opts[key] = value;
  }
  return opts;
}
const exists = (p) =>
  fs.access(p).then(
    () => true,
    () => false,
  );
async function hostDirs(opts) {
  if (opts["hosts-dir"]) return [path.resolve(opts["hosts-dir"])];
  const names = opts.browsers.length ? opts.browsers : Object.keys(BROWSERS);
  const dirs = [];
  for (const name of names) {
    if (!BROWSERS[name]) throw Error("unknown browser: " + name);
    const base = path.join(home, BROWSERS[name]);
    // A browser that was never run here has no folder; it is left alone unless named.
    if (opts.browsers.length || (await exists(base)))
      dirs.push(path.join(base, "NativeMessagingHosts"));
    // Brave on macOS (seen with 1.100) looks for hosts in Google Chrome's folder, not its own:
    // its log says "Can't find manifest" for a host registered only under BraveSoftware.
    if (mac && name === "brave" && (opts.browsers.length || (await exists(base))))
      dirs.push(path.join(home, BROWSERS.chrome, "NativeMessagingHosts"));
  }
  return [...new Set(dirs)];
}
function python() {
  for (const p of ["/usr/bin/python3", "/opt/homebrew/bin/python3", "/usr/local/bin/python3"])
    try {
      execFileSync(p, ["-c", "import json, struct, tempfile"], { stdio: "ignore" });
      return p;
    } catch {
      /* Try the next one. */
    }
  throw Error("python3 was not found; it runs the helper");
}

async function install(opts) {
  const helperHome = opts["helper-home"] ?? defaultHome;
  if (!/^[a-p]{32}$/.test(opts.id || ""))
    throw Error("give the extension id: --id <32 letters a-p> (see Tabfolio's settings)");
  await fs.mkdir(helperHome, { recursive: true });
  const script = path.join(helperHome, "tabfolio_backup.py");
  await fs.copyFile(path.join(root, "native/tabfolio_backup.py"), script);
  // The browser starts the host with a bare environment, so the launcher names python itself.
  const launcher = path.join(helperHome, "tabfolio-backup");
  await fs.writeFile(launcher, `#!/bin/sh\nexec "${python()}" -I "${script}" "$@"\n`, {
    mode: 0o755,
  });
  await fs.chmod(launcher, 0o755);
  // The agent command (native/tabfolio_agent.py) is installed beside it; its inbox stays off
  // until a command creates it.
  const agentScript = path.join(helperHome, "tabfolio_agent.py");
  await fs.copyFile(path.join(root, "native/tabfolio_agent.py"), agentScript);
  const agent = path.join(helperHome, "tabfolio-agent");
  await fs.writeFile(agent, `#!/bin/sh\nexec "${python()}" -I "${agentScript}" "$@"\n`, {
    mode: 0o755,
  });
  await fs.chmod(agent, 0o755);
  const config = {};
  const full = (p) => path.resolve(p.replace(/^~(?=\/|$)/, home));
  if (opts.dir) config.dir = full(opts.dir);
  if (opts["agent-dir"]) config.agentDir = full(opts["agent-dir"]);
  if (Object.keys(config).length)
    await fs.writeFile(path.join(helperHome, "config.json"), JSON.stringify(config) + "\n");
  const origin = "chrome-extension://" + opts.id + "/";
  for (const dir of await hostDirs(opts)) {
    const file = path.join(dir, HOST + ".json");
    let origins = [origin];
    try {
      const old = JSON.parse(await fs.readFile(file, "utf8"));
      origins = [...new Set([...(old.allowed_origins || []), origin])];
    } catch {
      /* A first install. */
    }
    await fs.mkdir(dir, { recursive: true });
    const manifest = {
      name: HOST,
      description: "Tabfolio backup helper: writes Tabfolio's backup files",
      path: launcher,
      type: "stdio",
      allowed_origins: origins,
    };
    await fs.writeFile(file, JSON.stringify(manifest, null, 2) + "\n");
    console.log(
      "Registered for " + path.relative(home, dir).replace(/\/NativeMessagingHosts$/, ""),
    );
  }
  console.log("Helper installed in " + helperHome + ". Reload Tabfolio to use it.");
}
async function uninstall(opts) {
  const helperHome = opts["helper-home"] ?? defaultHome;
  for (const dir of await hostDirs(opts)) {
    const file = path.join(dir, HOST + ".json");
    if (await exists(file)) {
      await fs.rm(file);
      console.log("Removed " + file);
    }
  }
  await fs.rm(helperHome, { recursive: true, force: true });
  console.log("Helper removed. Backup files were kept.");
}
async function status(opts) {
  for (const dir of await hostDirs(opts)) {
    const file = path.join(dir, HOST + ".json");
    console.log(((await exists(file)) ? "installed  " : "missing    ") + file);
  }
}

const opts = args();
const commands = { install, uninstall, status };
if (!commands[opts.command]) {
  console.log(
    "Usage: npm run helper -- install --id <extension id> [--dir <folder>] | uninstall | status",
  );
  process.exitCode = 1;
} else
  commands[opts.command](opts).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
