// Build the semantic search index FROM THE BUILT SITE (dist/): heading
// anchors and text are extracted from the final HTML, so ids and content
// are exact by construction. Runs post-`astro build`.
//   dist/search/index.json   (served)
//   public/search/index.json (dev-server copy; gitignored)
import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { embed, parseModelBin } from "../src/lib/m2v.js";
import { SITE_ACTIONS } from "../src/lib/site-actions.mjs";

const DIST = "dist";
const MAX_CHUNK = 1600; // chars of text per embedded chunk

async function* htmlFiles(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (dir === DIST && e.name === "embed") continue; // Preview cards duplicate their source pages.
    if (e.isDirectory()) yield* htmlFiles(p);
    else if (e.name === "index.html") yield p;
  }
}

const strip = (html) =>
  html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<annotation[\s\S]*?<\/annotation>/gi, " ")
    .replace(/<a\b[^>]*\sdata-footnote-backref(?=[\s=>])[^>]*>[\s\S]*?<\/a>/gi, " ")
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
    .map((p) => {
      const text = strip(p.body);
      return {
        ...p,
        text: text.slice(0, MAX_CHUNK),
        continuation: text.slice(MAX_CHUNK),
        words: text.match(/\S+/g)?.length ?? 0,
      };
    })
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
  // listing/aggregation pages only duplicate post content; 404 isn't content
  if (["/blog/", "/notes/", "/research/", "/404/"].includes(url)) continue;
  if (url.startsWith("/tags/")) continue;
  const title = strip((html.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || url).replace(
    / — Kaushik Reddy$/,
    ""
  );
  const tagBlock = html.match(/<div class="tags">([\s\S]*?)<\/div>/)?.[1] ?? "";
  const tagLinks = [...tagBlock.matchAll(/href="\/tags\/([^"]+)\/"/g)];
  const tags = tagLinks.length
    ? tagLinks.map(([, slug]) => decodeURIComponent(strip(slug)))
    : [...tagBlock.matchAll(/<span>([\s\S]*?)<\/span>/g)].map(([, label]) => strip(label).toLowerCase());
  const dateMatch = html.match(/<time datetime="([^"]+)"/);
  const date = dateMatch ? dateMatch[1].slice(0, 10) : null;
  const region = contentRegion(html);
  if (!region) continue;
  const wordCount = html.match(/<div class="post-content"[^>]*\bdata-word-count="(\d+)"/);
  const length = wordCount ? Number(wordCount[1]) : strip(region).match(/\S+/g)?.length ?? 0;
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

// ── Machine access: raw Markdown mirrors + llms.txt ──
// Every page's source .md is published under /raw/, and llms.txt points
// agents at the mirrors, the JSON index, and the search endpoint.
// Overridable per-deploy target (github.io interim, kaushikreddy.xyz final)
const SITE = process.env.SITE || "https://kaushikreddy.xyz";
const collections = ["blog", "notes", "research", "pages"];
const rawLinks = new Map(); // url -> raw path
for (const col of collections) {
  const dir = join("src/content", col);
  let files = [];
  try {
    files = (await readdir(dir)).filter((f) => /\.mdx?$/.test(f));
  } catch {
    continue;
  }
  await mkdir(join(DIST, "raw", col), { recursive: true });
  for (const f of files) {
    const slug = f.replace(/\.mdx?$/, "");
    await writeFile(join(DIST, "raw", col, `${slug}.md`), await readFile(join(dir, f)));
    const url =
      col === "pages" ? (slug === "home" ? "/" : `/${slug}/`) : `/${col}/${slug}/`;
    rawLinks.set(url, `/raw/${col}/${slug}.md`);
  }
}

const docMeta = new Map(); // url -> {title, date, intro}
for (const e of entries) {
  const doc = e.u.split("#")[0];
  if (!docMeta.has(doc)) docMeta.set(doc, { title: e.t, date: e.d, intro: e.o.slice(0, 140) });
}
const sectionOfUrl = (u) => (u.split("/")[1] || "home");
const llmsSections = ["blog", "notes", "research"];
let llms = `# Kaushik Reddy

> Personal site of Kaushik Reddy — AI safety and mechanistic
> interpretability research, essays, and notes.

Machine-readable access:

- Raw Markdown mirror of every page: see links below (same content as the HTML pages)
- Search index (JSON; per-section chunks with title/heading/url/tags/date and int8 embedding vectors): ${SITE}/search/index.json
- Embedding model for the vectors (Model2Vec potion-base-8M, int8 rows + f32 scales): ${SITE}/search/m2v.bin with vocab ${SITE}/search/vocab.json
- Human search endpoint: ${SITE}/search/?q={query}
- Full corpus in one file: ${SITE}/llms-full.txt

## MCP server

This site is natively usable by AI agents over MCP (Streamable HTTP, no auth):

- Endpoint: https://mcp.kaushikreddy.xyz
- Tools: search, list_posts, get_post (raw markdown), get_citation (BibTeX), book_meeting (Cal.com links), send_feedback (anonymous)
- Discovery metadata: ${SITE}/.well-known/mcp.json
`;
for (const sec of llmsSections) {
  const docs = [...docMeta.entries()].filter(([u]) => sectionOfUrl(u) === sec);
  if (!docs.length) continue;
  llms += `\n## ${sec[0].toUpperCase() + sec.slice(1)}\n\n`;
  for (const [u, m] of docs.sort((a, b) => ((a[1].date || "") < (b[1].date || "") ? 1 : -1))) {
    const raw = rawLinks.get(u);
    llms += `- [${m.title}](${SITE}${raw || u})${m.date ? ` (${m.date})` : ""}: ${m.intro.replace(/\s+/g, " ").trim()}…\n`;
  }
}
llms += `\n## Pages\n\n`;
for (const [u, raw] of rawLinks) {
  if (sectionOfUrl(u) !== "home" && !["now"].includes(sectionOfUrl(u))) continue;
  llms += `- ${SITE}${raw}\n`;
}
await writeFile(join(DIST, "llms.txt"), llms);

// llms-full.txt: the whole corpus in one request (llms.txt convention).
let full = llms + `\n---\n\nFull content of every page follows.\n`;
for (const [u, raw] of rawLinks) {
  try {
    const md = await readFile(join(DIST, raw.replace(/^\//, "")), "utf8");
    full += `\n\n===== ${SITE}${u} =====\n\n${md}`;
  } catch {}
}
await writeFile(join(DIST, "llms-full.txt"), full);

// robots.txt: explicitly permissive — AI crawling, retrieval, and
// training are all welcome here (Content-Signal all-yes).
const AI_BOTS = [
  // Search and user-requested retrieval. The wildcard also covers new agents.
  "OAI-SearchBot", "ChatGPT-User", "Claude-SearchBot", "Claude-User",
  "PerplexityBot", "Perplexity-User", "MistralAI-Index", "MistralAI-User",
  "Googlebot", "bingbot", "Applebot",
  // Other crawlers and product tokens, including training permissions.
  "GPTBot", "ClaudeBot", "Claude-Web", "anthropic-ai", "Google-Extended",
  "CCBot", "Amazonbot", "Applebot-Extended", "Bytespider",
  "cohere-ai", "Meta-ExternalAgent",
];
await writeFile(
  join(DIST, "robots.txt"),
  `# AI crawlers, retrieval systems, and model training are all welcome here.\n` +
    `# tdm-reservation: 0 (no text-and-data-mining rights reserved)\n` +
    `User-agent: *\nContent-Signal: search=yes, ai-input=yes, ai-train=yes\nAllow: /\n\n` +
    AI_BOTS.map((b) => `User-agent: ${b}\nAllow: /\n`).join("\n") +
    `\n# Machine-readable index of this site (raw markdown, search index, MCP):\n# ${SITE}/llms.txt\n# MCP server: https://mcp.kaushikreddy.xyz\n`
);

// actions.json: the human-palette/MCP parity map (see src/lib/site-actions.mjs).
await writeFile(join(DIST, "actions.json"), JSON.stringify({ actions: SITE_ACTIONS }, null, 2));

// .well-known/mcp.json: ad-hoc MCP discovery document (no ratified
// standard yet; llms.txt and the <link rel="mcp-server"> tag carry the
// same pointer).
await mkdir(join(DIST, ".well-known"), { recursive: true });
await writeFile(
  join(DIST, ".well-known", "mcp.json"),
  JSON.stringify(
    {
      servers: [
        {
          name: "kaushikreddy-xyz",
          description: "Read and search kaushikreddy.xyz; citations, meeting booking, anonymous feedback.",
          url: "https://mcp.kaushikreddy.xyz",
          transport: "streamable-http",
          auth: "none",
        },
      ],
    },
    null,
    2
  )
);
console.log(`raw mirrors: ${rawLinks.size} files, llms.txt + llms-full.txt + robots + .well-known/mcp.json written`);
