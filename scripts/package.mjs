// Zip dist/chromium into dist/Tabfolio-Chromium.zip for a store upload or a manual install.
import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "dist", "chromium");
const out = path.join(root, "dist", "Tabfolio-Chromium.zip");
if (!existsSync(path.join(src, "manifest.json"))) {
  console.error("dist/chromium is missing: run `npm run build` first");
  process.exit(1);
}
rmSync(out, { force: true });
execFileSync("zip", ["-qr", out, "."], { cwd: src, stdio: "inherit" });
console.log("wrote " + path.relative(root, out));
