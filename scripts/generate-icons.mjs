import { readFileSync, writeFileSync, rmSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { execSync } from "node:child_process";

const root = process.cwd();
const iconsDir = join(root, "src-tauri", "icons");
const svgPath = join(iconsDir, "icon.svg");
const pngPath = join(iconsDir, "icon.png");

const svg = readFileSync(svgPath, "utf-8");
const resvg = new Resvg(svg, {
  fitTo: { mode: "width", value: 1024 },
  background: "transparent",
});

const pngData = resvg.render();
writeFileSync(pngPath, pngData.asPng());
console.log(`Generated ${pngPath}`);

// Generate platform icons via Tauri CLI
execSync(`pnpm tauri icon "${pngPath}" --output "${iconsDir}"`, {
  stdio: "inherit",
  cwd: root,
});

// Keep only files referenced by tauri.conf.json
const keep = new Set([
  "icon.svg",
  "icon.png",
  "32x32.png",
  "128x128.png",
  "128x128@2x.png",
  "icon.icns",
  "icon.ico",
]);

for (const entry of readdirSync(iconsDir, { withFileTypes: true })) {
  const name = entry.name;
  const fullPath = join(iconsDir, name);
  if (keep.has(name)) continue;

  rmSync(fullPath, { recursive: true, force: true });
  console.log(`Cleaned up ${name}`);
}

console.log("Icons regenerated successfully.");
