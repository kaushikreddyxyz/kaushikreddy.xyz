import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

// Licensed web fonts live outside Git. Cloudflare Builds can reuse deployed files.
const css = readFileSync("src/styles/fonts.css", "utf8");
const paths = new Set();
for (const match of css.matchAll(/url\(\s*["']?(\/fonts\/[^"')]+)["']?\s*\)/g)) {
  paths.add(match[1].trim());
}
const missing = [...paths].filter(path => !existsSync(join("public", path)));
if (missing.length && process.argv.includes("--restore")) {
  await Promise.all(missing.map(async path => {
    const response = await fetch(new URL(path, "https://dev.kaushikreddy.xyz"), {
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`Could not restore ${path} (HTTP ${response.status})`);
    const font = Buffer.from(await response.arrayBuffer());
    if (font.length < 48 || font.toString("ascii", 0, 4) !== "wOF2" || font.readUInt32BE(8) !== font.length) {
      throw new Error(`The deployed ${path} is not a complete WOFF2 font`);
    }
    const target = join("public", path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, font);
  }));
  console.log(`Restored ${missing.length} web fonts from dev.`);
} else if (missing.length) {
  console.error("Restore the missing files in public/fonts before deploying the dev site:");
  console.error(missing.map(path => join("public", path)).join("\n"));
  process.exitCode = 1;
}
