// One-time: convert Model2Vec potion-base-8M into the site's compact
// search-model format. Downloads from HF if not cached in /tmp/m2v.
//   public/search/m2v.bin    int8 row-quantized embedding matrix + f32 row scales
//   public/search/vocab.json WordPiece vocab + meta
// Run: node scripts/prepare-search-model.mjs
import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import { join } from "node:path";

const CACHE = "/tmp/m2v";
const HF = "https://huggingface.co/minishlab/potion-base-8M/resolve/main";
const OUT = "public/search";

async function fetchCached(name) {
  const p = join(CACHE, name);
  try {
    await access(p);
  } catch {
    await mkdir(CACHE, { recursive: true });
    const res = await fetch(`${HF}/${name}`);
    if (!res.ok) throw new Error(`download failed: ${name} ${res.status}`);
    await writeFile(p, Buffer.from(await res.arrayBuffer()));
  }
  return readFile(p);
}

const st = await fetchCached("model.safetensors");
const headerLen = Number(st.readBigUInt64LE(0));
const header = JSON.parse(st.subarray(8, 8 + headerLen).toString("utf8"));
const info = header.embeddings;
if (!info || info.dtype !== "F32") throw new Error("unexpected safetensors layout");
const [rows, dims] = info.shape;
const dataStart = 8 + headerLen + info.data_offsets[0];
const mat = new Float32Array(st.buffer, st.byteOffset + dataStart, rows * dims);

// Per-row symmetric int8 quantization.
const q = new Int8Array(rows * dims);
const scales = new Float32Array(rows);
for (let r = 0; r < rows; r++) {
  let m = 0;
  for (let d = 0; d < dims; d++) m = Math.max(m, Math.abs(mat[r * dims + d]));
  const s = m > 0 ? m / 127 : 1;
  scales[r] = s;
  for (let d = 0; d < dims; d++) q[r * dims + d] = Math.round(mat[r * dims + d] / s);
}

const tok = JSON.parse((await fetchCached("tokenizer.json")).toString("utf8"));
if (tok.model.type !== "WordPiece") throw new Error("expected WordPiece tokenizer");
const vocab = tok.model.vocab;
const unkId = vocab[tok.model.unk_token ?? "[UNK]"] ?? 0;

await mkdir(OUT, { recursive: true });
const bin = Buffer.concat([
  Buffer.from(q.buffer, q.byteOffset, q.byteLength),
  Buffer.from(scales.buffer, scales.byteOffset, scales.byteLength),
]);
await writeFile(join(OUT, "m2v.bin"), bin);
await writeFile(
  join(OUT, "vocab.json"),
  JSON.stringify({ meta: { rows, dims, unkId }, vocab })
);
console.log(`m2v.bin ${(bin.length / 1e6).toFixed(1)}MB, vocab ${rows} tokens, ${dims} dims`);
