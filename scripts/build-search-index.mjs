// Build the semantic search index FROM THE BUILT SITE (dist/): heading
// anchors and text are extracted from the final HTML, so ids and content
// are exact by construction. Runs post-`astro build`.
//   dist/search/index.json   (served)
//   public/search/index.json (dev-server copy; gitignored)
import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { embed, parseModelBin } from "../src/lib/m2v.js";

const DIST = "dist";
const MAX_CHUNK = 1600; // chars of text per embedded chunk

async function* htmlFiles(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* htmlFiles(p);
    else if (e.name === "index.html") yield p;
  }
}

const strip = (html) =>
  html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<annotation[\s\S]*?<\/annotation>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/\s+/g, " ")
    .trim();

function contentRegion(html) {
  // The searchable region of each page type, in priority order.
  for (const cls of ["post-content", "page-content", "home-bio", "blog-list"]) {
    const m = html.indexOf(`class="${cls}`);
    const m2 = m === -1 ? html.indexOf(`${cls}"`) : m;
    if (m2 !== -1) {
      // slice from AFTER the marker's opening tag (a mid-tag start would
      // leak attribute fragments into the first chunk's text)
      const tagEnd = html.indexOf(">", m2);
      const start = tagEnd === -1 ? m2 : tagEnd + 1;
      const end = html.indexOf("<footer", start);
      return html.slice(start, end === -1 ? undefined : end);
    }
  }
  return null;
}

function chunks(region) {
  // Split on h2/h3 with ids; the intro (before the first heading) is its
  // own chunk with no anchor.
  const parts = [];
  const re = /<h([23])[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/h\1>/g;
  let last = 0;
  let prev = null;
  let m;
  while ((m = re.exec(region))) {
    const body = region.slice(last, m.index);
    parts.push({ anchor: prev?.anchor ?? null, heading: prev?.heading ?? null, body });
    prev = { anchor: m[2], heading: strip(m[3]) };
    last = re.lastIndex;
  }
  parts.push({ anchor: prev?.anchor ?? null, heading: prev?.heading ?? null, body: region.slice(last) });
  return parts
    .map((p) => ({ ...p, text: strip(p.body).slice(0, MAX_CHUNK) }))
    .filter((p) => p.text.length > 40 || p.heading);
}

// load model
const meta = JSON.parse(await readFile("public/search/vocab.json", "utf8"));
const bin = await readFile("public/search/m2v.bin");
const model = {
  ...parseModelBin(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength), meta.meta),
  vocab: meta.vocab,
  unkId: meta.meta.unkId,
};

const entries = [];
for await (const file of htmlFiles(DIST)) {
  const html = await readFile(file, "utf8");
  const url = "/" + file.slice(DIST.length + 1).replace(/index\.html$/, "");
  if (url.startsWith("/search")) continue;
  // listing pages only duplicate post descriptions; 404 isn't content
  if (["/blog/", "/notes/", "/research/", "/404/"].includes(url)) continue;
  const title = strip((html.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || url).replace(
    / — Kaushik Reddy$/,
    ""
  );
  const tagsMatch = html.match(/<div class="tags">([\s\S]*?)<\/div>/);
  const tags = tagsMatch
    ? [...tagsMatch[1].matchAll(/<span>([\s\S]*?)<\/span>/g)].map((m) => strip(m[1]).toLowerCase())
    : [];
  const region = contentRegion(html);
  if (!region) continue;
  for (const c of chunks(region)) {
    // Title and heading are repeated to weight them in the mean-pooled
    // embedding — cheap and measurably improves section-level retrieval.
    const textForVec = `${title}. ${title}. ${
      c.heading ? c.heading + ". " + c.heading + ". " : ""
    }${c.text}`;
    const v = embed(model, textForVec);
    // int8-quantize the doc vector (unit norm, so a shared scale works)
    const q = new Int8Array(model.dims);
    for (let d = 0; d < model.dims; d++) q[d] = Math.round(v[d] * 127);
    entries.push({
      t: title,
      h: c.heading,
      u: c.anchor ? `${url}#${c.anchor}` : url,
      s: c.text.slice(0, 180),
      x: `${title} ${c.heading || ""} ${c.text}`.toLowerCase(),
      g: tags,
      v: Buffer.from(q.buffer).toString("base64"),
    });
  }
}

const index = { dims: model.dims, entries };
const json = JSON.stringify(index);
await mkdir(join(DIST, "search"), { recursive: true });
await writeFile(join(DIST, "search", "index.json"), json);
await mkdir("public/search", { recursive: true });
await writeFile("public/search/index.json", json);
console.log(`search index: ${entries.length} chunks, ${(json.length / 1024).toFixed(0)}KB`);
