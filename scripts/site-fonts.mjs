import { existsSync, readFileSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const stylesheet = new URL("../src/styles/fonts.css", import.meta.url);
const urls = [...readFileSync(stylesheet, "utf8").matchAll(/url\(\s*["']?([^"')\s]+)["']?\s*\)/g)];
export const publishedFonts = new Set(urls.map(([, url]) => {
  if (!/^\/fonts\/[\w.-]+\.woff2$/.test(url)) {
    throw new Error(`Unexpected production font URL in fonts.css: ${url}`);
  }
  return url.slice("/fonts/".length);
}));
if (!publishedFonts.size) throw new Error("No production webfonts found in fonts.css");

export function validateFont(bytes, name) {
  if (bytes.length < 48 || bytes.toString("ascii", 0, 4) !== "wOF2" ||
      bytes.readUInt32BE(8) !== bytes.length || bytes.readUInt16BE(12) === 0 ||
      bytes.readUInt16BE(14) !== 0 || bytes.readUInt32BE(20) === 0 ||
      bytes.readUInt32BE(20) > bytes.length - 48) {
    throw new Error(`${name} is not a complete WOFF2 font`);
  }
}

const privateFonts = fileURLToPath(new URL("../private/site-fonts/web/", import.meta.url));
export function fontSource(publicDir, requirePrivate = false) {
  if (existsSync(privateFonts)) return privateFonts;
  if (requirePrivate) {
    throw new Error("Private webfonts are missing. Initialize private/site-fonts before building.");
  }
  return join(publicDir, "fonts");
}

// Astro copies publicDir wholesale. Stage only deployable assets before Astro
// sees them, so desktop originals and local font experiments cannot enter dist.
export function productionFontAssets() {
  let staging;
  return {
    name: "production-font-assets",
    hooks: {
      "astro:config:setup": async ({ command, config, updateConfig }) => {
        if (command !== "build") return;
        const source = fileURLToPath(config.publicDir);
        const sourceFonts = fontSource(source);
        const localFonts = join(source, "fonts");
        staging = await mkdtemp(join(tmpdir(), "site-public-"));
        try {
          await cp(source, staging, { recursive: true, filter: path => path !== localFonts });
          await mkdir(join(staging, "fonts"));
          for (const name of publishedFonts) {
            const bytes = await readFile(join(sourceFonts, name));
            validateFont(bytes, name);
            await writeFile(join(staging, "fonts", name), bytes);
          }
          updateConfig({ publicDir: pathToFileURL(staging + "/") });
        } catch (error) {
          await rm(staging, { recursive: true, force: true });
          throw error;
        }
      },
      "astro:build:done": async () => {
        await rm(staging, { recursive: true, force: true });
      },
    },
  };
}
