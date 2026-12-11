import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fontSource, publishedFonts, validateFont } from "./site-fonts.mjs";

const source = fontSource("public", process.argv.includes("--require-private"));
for (const name of publishedFonts) {
  validateFont(await readFile(join(source, name)), name);
}
console.log(`Checked ${publishedFonts.size} production webfonts.`);
