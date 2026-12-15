// Build the semantic search index FROM THE BUILT SITE (dist/): heading
// anchors and text are extracted from the final HTML, so ids and content
// are exact by construction. Runs post-`astro build`.
//   dist/search/index.json   (served)
//   public/search/index.json (dev-server copy; gitignored)
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { parse, parseFragment, serialize, serializeOuter } from "parse5";
import { embed, parseModelBin } from "../src/lib/m2v.js";
import { writeExports } from "./write-exports.mjs";

const DIST = "dist";
const MAX_CHUNK = 1600; // chars of text per embedded chunk

const { posts } = JSON.parse(await readFile(join(DIST, "catalog.json"), "utf8"));

// KaTeX renders each expression twice (MathML and HTML). Index the original
// TeX annotation instead, leaving both representations intact in the page.
function findTex(node) {
  if (node.tagName === "annotation" &&
      node.attrs.some(a => a.name === "encoding" && a.value === "application/x-tex")) {
    return node.childNodes.map(child => child.value).join("").trim();
  }
  for (const child of node.childNodes ?? []) {
    const tex = findTex(child);
    if (tex) return tex;
  }
}

// Inline tags can split words or sit next to punctuation. Insert spaces
// only at boundaries where the reader sees a break in the text.
const breaks = new Set([
  "p", "div", "section", "br", "hr", "li", "dt", "dd", "pre", "blockquote",
  "h1", "h2", "h3", "h4", "h5", "h6", "td", "th", "figure", "figcaption",
]);

function searchText(node) {
  if (node.nodeName === "#text") return node.value;
  if (["script", "style", "annotation"].includes(node.tagName) ||
      node.attrs?.some(a => a.name === "data-footnote-backref")) return "";
  if (node.attrs?.some(a => a.name === "class" && a.value.split(/\s+/).includes("katex"))) {
    const tex = findTex(node);
    if (tex) return "$" + tex + "$";
  }
  const text = (node.childNodes ?? []).map(searchText).join("");
  const separate = breaks.has(node.tagName) || node.attrs?.some(a => a.name === "data-footnote-ref");
  return separate ? " " + text + " " : text;
}

const strip = html => searchText(parseFragment(html)).replace(/\s+/g, " ").trim();

function contentRegion(node) {
  const classes = node.attrs?.find(a => a.name === "class")?.value.split(/\s+/);
  if (classes?.some(cls => ["post-content", "page-content", "home-bio", "blog-list"].includes(cls))) {
    return node;
  }
  for (const child of node.childNodes ?? []) {
    const region = contentRegion(child);
    if (region !== null) return region;
  }
  return null;
}

function chunks(content) {
  // Each rendered endnote has its own anchor. Keep its whole body together
  // (including nested lists) and omit the shared screen-reader heading.
  const notes = [];
  let region = "";
  for (const node of content.childNodes) {
    if (!node.attrs?.some(a => a.name === "data-footnotes")) {
      region += serializeOuter(node);
      continue;
    }
    const list = node.childNodes.find(child => child.tagName === "ol");
    for (const item of list?.childNodes ?? []) {
      if (item.tagName !== "li") continue;
      const anchor = item.attrs.find(a => a.name === "id")?.value;
      notes.push({ anchor, heading: `Footnote ${notes.length + 1}`, body: serialize(item) });
    }
  }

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
  return parts.concat(notes)
    .map((p) => {
      const text = strip(p.body);
      return {
        ...p,
        text: text.slice(0, MAX_CHUNK),
        continuation: text.slice(MAX_CHUNK),
        words: text.match(/\S+/g)?.length ?? 0,
      };
    })
    .filter((p) => p.text.length > 0 || p.heading);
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
for (const doc of posts) {
  const { title, tags, date } = doc;
  const url = new URL(doc.url).pathname;
  const html = await readFile(join(DIST, decodeURIComponent(url), "index.html"), "utf8");
  const region = contentRegion(parse(html));
  if (region === null) throw new Error("Missing searchable content: " + url);
  const wordCount = html.match(/<div class="post-content"[^>]*\bdata-word-count="(\d+)"/);
  const length = wordCount ? Number(wordCount[1]) : strip(serialize(region)).match(/\S+/g)?.length ?? 0;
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
      // original-case text: grep-style excerpts render from this; the
      // lowercase search copy and short snippet are derived client-side.
      o: c.text,
      ...(c.continuation ? { p: c.continuation } : {}),
      g: tags,
      d: date,
      w: length,
      l: c.words,
      v: Buffer.from(q.buffer).toString("base64"),
    });
  }
}

// Confidence calibration: anchor the score scale to this corpus's own
// similarity distributions — cross-document pairs approximate "unrelated"
// (lo) and adjacent same-document chunks approximate "clearly related"
// (hi). The client maps a query-chunk cosine linearly between them, so
// displayed confidence is absolute-ish, not relative to the top hit.
const byDoc = new Map();
for (const e of entries) {
  const doc = e.u.split("#")[0];
  if (!byDoc.has(doc)) byDoc.set(doc, []);
  const b = Buffer.from(e.v, "base64");
  byDoc.get(doc).push(new Int8Array(b.buffer, b.byteOffset, b.length));
}
const cos = (a, b) => {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += a[i] * b[i];
  return d / (127 * 127);
};
const same = [];
for (const vecs of byDoc.values()) {
  for (let i = 1; i < vecs.length; i++) same.push(cos(vecs[i - 1], vecs[i]));
}
const docs = [...byDoc.entries()];
const cross = [];
let seed = 42;
const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
for (let n = 0; n < 2000 && docs.length > 1; n++) {
  const a = docs[Math.floor(rand() * docs.length)];
  let b = docs[Math.floor(rand() * docs.length)];
  if (a[0] === b[0]) continue;
  const va = a[1][Math.floor(rand() * a[1].length)];
  const vb = b[1][Math.floor(rand() * b[1].length)];
  cross.push(cos(va, vb));
}
const q = (arr, p) => {
  const s = [...arr].sort((x, y) => x - y);
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0;
};
let lo = q(cross, 0.5);
let hi = q(same, 0.75);
if (!(hi > lo + 0.05)) {
  lo = 0.15;
  hi = 0.55;
}
console.log(
  `calibration: lo=${lo.toFixed(3)} (cross-doc median), hi=${hi.toFixed(3)} (same-doc p75), ` +
    `${same.length} same / ${cross.length} cross pairs`
);

const index = { dims: model.dims, calib: { lo: +lo.toFixed(4), hi: +hi.toFixed(4) }, entries };
const json = JSON.stringify(index);
await mkdir(join(DIST, "search"), { recursive: true });
await writeFile(join(DIST, "search", "index.json"), json);
await mkdir("public/search", { recursive: true });
await writeFile("public/search/index.json", json);
console.log(`search index: ${entries.length} chunks, ${(json.length / 1024).toFixed(0)}KB`);

await writeExports(DIST, posts);
