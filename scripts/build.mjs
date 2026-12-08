// Build the extension into dist/chromium: bundle the TypeScript entry points with esbuild and
// copy the static files. `--watch` rebuilds on change.
import * as esbuild from "esbuild";
import { cp, mkdir, rm, watch as fsWatch } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "dist", "chromium");
const watching = process.argv.includes("--watch");

// [source relative to src/, destination relative to dist/chromium/]
const statics = [
  ["manifest.json", "manifest.json"],
  ["_locales", "_locales"],
  ["icons", "icons"],
  ["lazy/lazy.html", "lazy.html"],
  ["lazy/lazy.css", "lazy.css"],
  ["manager/workspace.html", "workspace.html"],
  ["manager/style.css", "style.css"],
  ["quick/quick.html", "quick.html"],
  ["capture/offscreen.html", "offscreen.html"],
];
const entryPoints = {
  background: "src/background.ts",
  ui: "src/manager/main.tsx",
  lazy: "src/lazy/lazy.ts",
  quick: "src/quick/quick.tsx",
  capture: "src/capture/page.ts",
  offscreen: "src/capture/offscreen.ts",
};

async function copyStatics() {
  for (const [from, to] of statics)
    await cp(path.join(root, "src", from), path.join(out, to), {
      recursive: true,
      force: true,
    });
}

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await copyStatics();
const ctx = await esbuild.context({
  absWorkingDir: root,
  entryPoints,
  outdir: out,
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["chrome120", "safari17"],
  jsx: "automatic",
  jsxImportSource: "preact",
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  legalComments: "none",
  logLevel: "info",
});
if (!watching) {
  await ctx.rebuild();
  await ctx.dispose();
  console.log("built " + path.relative(root, out));
} else {
  await ctx.watch();
  console.log("watching src/ (bundles and static files)");
  const seen = new Set();
  for await (const event of fsWatch(path.join(root, "src"), { recursive: true })) {
    const key = event.filename + Date.now().toString().slice(0, -2);
    if (seen.has(key)) continue;
    seen.add(key);
    if (!/\.(ts|tsx)$/.test(event.filename || "")) await copyStatics();
  }
}
