import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Licensed web fonts are supplied locally and intentionally excluded from Git.
const css = readFileSync("src/styles/fonts.css", "utf8");
const paths = new Set();
for (const match of css.matchAll(/url\(\s*["']?(\/fonts\/[^"')]+)["']?\s*\)/g)) {
  paths.add(join("public", match[1].trim()));
}
const missing = [...paths].filter(path => !existsSync(path));
if (missing.length) {
  console.error("Restore the missing files in public/fonts before deploying the dev site:");
  console.error(missing.join("\n"));
  process.exitCode = 1;
}
