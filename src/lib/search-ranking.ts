import { embed } from './m2v.js';
import { filteredEntries, terms, type Entry, type Result, type SearchMode } from './search-matching';

export interface SearchIndex {
  dims: number;
  calib?: { lo: number; hi: number };
  entries: Entry[];
}

export interface Model {
  mat: Int8Array;
  scales: Float32Array;
  vocab: Record<string, number>;
  unkId: number;
  dims: number;
}

function decodeVec(e: Entry): Int8Array {
  if (!e.vec) {
    const raw = atob(e.v);
    const arr = new Int8Array(raw.length);
    for (let i = 0; i < raw.length; i++) arr[i] = (raw.charCodeAt(i) << 24) >> 24;
    e.vec = arr;
  }
  return e.vec;
}

function distinctQueryWords(text: string): string {
  return [...new Set(text.toLowerCase().trim().split(/\s+/))].join(' ');
}

export function hasOnlyRepeatedLetterRuns(queryTerms: string[]): boolean {
  return queryTerms.length > 0 && queryTerms.every((term) => /(\p{L})\1{4,}/u.test(term));
}

// Light stemming so plurals and simple suffixes still match — used only
// until the model is ready; embedding expansion below is strictly better.
export function stemOf(t: string): string | null {
  if (t.length < 5) return null;
  if (t.endsWith('ing')) return t.slice(0, -3);
  if (t.endsWith('es')) return t.slice(0, -2);
  if (t.endsWith('s') || t.endsWith('d')) return t.slice(0, -1);
  return null;
}

function countHits(x: string, term: string, cap = 8): number {
  let hits = 0;
  let at = -1;
  while (hits < cap && (at = x.indexOf(term, at + 1)) !== -1) hits++;
  return hits;
}

function tf(entry: Entry, variants: { w: string; wt: number }[]): number {
  let best = 0;
  for (const v of variants) best = Math.max(best, v.wt * countHits(entry.x, v.w));
  return best;
}

export function compareResults(a: Result, b: Result): number {
  if (a.conf === null && b.conf === null) return b.score - a.score;
  if (a.conf === null) return 1;
  if (b.conf === null) return -1;
  return b.conf - a.conf || b.score - a.score;
}

// Query expansions are memoized for the lifetime of this index and model.
export class SearchRanker {
  private rowNorms: Float32Array | null = null;
  private vocabTokens: { tok: string; id: number }[] | null = null;
  private readonly expCache = new Map<string, { w: string; wt: number }[]>();

  constructor(private readonly index: SearchIndex, private readonly model: Model | null = null,
    private readonly expandTerms = true) {}

  // Embedding-based query expansion: each query term pulls in its nearest
  // vocabulary neighbours ("editing" → "edit", "edits") which contribute to
  // BM25 at reduced weight. Subsumes stemming with actual semantics; ~5ms
  // per new term against the 29k-row static matrix, cached thereafter.
  private expansionsOf(term: string, model: Model): { w: string; wt: number }[] {
    const hit = this.expCache.get(term);
    if (hit) return hit;
    const { mat, scales, dims, vocab } = model;
    if (!this.vocabTokens) {
      this.vocabTokens = Object.entries(vocab)
        .filter(([t]) => /^[a-z]{3,}$/.test(t))
        .map(([tok, id]) => ({ tok, id }));
    }
    if (!this.rowNorms) {
      const rows = model.scales.length;
      this.rowNorms = new Float32Array(rows);
      for (let r = 0; r < rows; r++) {
        let n = 0;
        const off = r * dims;
        for (let d = 0; d < dims; d++) {
          const v = mat[off + d] * scales[r];
          n += v * v;
        }
        this.rowNorms[r] = Math.sqrt(n) || 1;
      }
    }
    const qv = embed(model, term); // unit-normalized
    const scored: { w: string; sim: number }[] = [];
    for (const { tok, id } of this.vocabTokens) {
      if (tok === term) continue;
      const off = id * dims;
      let dot = 0;
      for (let d = 0; d < dims; d++) dot += qv[d] * mat[off + d];
      const sim = (dot * scales[id]) / this.rowNorms[id];
      if (sim >= 0.6) scored.push({ w: tok, sim });
    }
    scored.sort((a, b) => b.sim - a.sim);
    const out = scored.slice(0, 2).map((s) => ({ w: s.w, wt: 0.6 }));
    this.expCache.set(term, out);
    return out;
  }

  private variantsOf(term: string): { w: string; wt: number }[] {
    if (this.model && this.expandTerms) {
      return [{ w: term, wt: 1 }, ...this.expansionsOf(term, this.model)];
    }
    const stem = stemOf(term);
    return stem ? [{ w: term, wt: 1 }, { w: stem, wt: 0.85 }] : [{ w: term, wt: 1 }];
  }

  private bm25(entries: Entry[], qTerms: string[]): number[] {
    const N = entries.length;
    const allVariants = qTerms.map((term) => this.variantsOf(term));
    const idf = allVariants.map((vars) => {
      const df = entries.reduce(
        (n, e) => n + (vars.some((v) => e.x.includes(v.w)) ? 1 : 0),
        0
      );
      return Math.log(1 + (N - df + 0.5) / (df + 0.5));
    });
    return entries.map((e) => {
      let s = 0;
      for (let i = 0; i < qTerms.length; i++) {
        const f = tf(e, allVariants[i]);
        s += idf[i] * (f / (f + 1.2));
      }
      return s;
    });
  }

  private calibrate(cosRaw: number): number {
    const { lo, hi } = this.index.calib || { lo: 0.15, hi: 0.55 };
    return Math.min(1, Math.max(0, (cosRaw - lo) / (hi - lo)));
  }

  search(text: string, scopes: string[], tags: string[], limit: number, mode: SearchMode): Result[] {
    const pool = filteredEntries(this.index.entries, scopes, tags);
    if (pool.length === 0) return [];
    const seen = new Set<string>();
    const isFirstAnchor = (entry: Entry) => {
      if (seen.has(entry.u)) return false;
      seen.add(entry.u);
      return true;
    };
    if (!text) {
      return pool
        .filter(isFirstAnchor)
        .slice(0, limit)
        .map((e) => ({ entry: e, score: 1, conf: null }));
    }

    const rawTerms = terms(text);
    const qTerms = [...new Set(rawTerms)];
    // Long letter runs can dominate the subword embedding. Keep them searchable
    // when they actually occur in the corpus, but skip semantic guesses otherwise.
    if (
      mode === 'smart' &&
      hasOnlyRepeatedLetterRuns(qTerms) &&
      !pool.some((entry) => qTerms.some((term) => entry.x.includes(term)))
    ) {
      return [];
    }
    const lex = this.bm25(pool, qTerms);
    const maxLex = Math.max(...lex, 1e-6);

    let ranked: Result[];
    if (this.model && mode === 'smart') {
      const qv = embed(this.model, distinctQueryWords(text));
      const sem = pool.map((e) => {
        if (!e.v) return 0; // A catalog-only metadata entry has no passage vector.
        const v = decodeVec(e);
        let dot = 0;
        for (let d = 0; d < this.index.dims; d++) dot += qv[d] * v[d];
        return dot / 127;
      });
      const maxSem = Math.max(...sem, 1e-6);
      const depth = Math.max(30, limit * 4);
      const order = pool.map((_, i) => i).sort((a, b) => sem[b] - sem[a]).slice(0, depth);
      const phrase = text.trim().toLowerCase();
      ranked = order.map((i) => {
        const e = pool[i];
        let s = 0.62 * Math.max(0, sem[i] / maxSem) + 0.28 * (lex[i] / maxLex);
        if (rawTerms.length >= 2 && e.x.includes(phrase)) s += 0.1;
        if (qTerms.some((t) => e.t.toLowerCase().includes(t))) s += 0.06;
        return { entry: e, score: s, conf: this.calibrate(sem[i]), source: 'local' };
      });
    } else {
      ranked = pool
        .map((e, i) => ({ entry: e, score: lex[i] / maxLex, conf: null }))
        .filter((r) => r.score > 0);
    }

    ranked.sort(compareResults);
    const out: Result[] = [];
    for (const r of ranked) {
      if (!isFirstAnchor(r.entry)) continue;
      out.push(r);
      if (out.length === limit) break;
    }
    return out;
  }
}
