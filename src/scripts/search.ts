// Cmd/Ctrl+K (or "/") search palette.
//
// Retrieval is two-stage: a Model2Vec semantic pass over every chunk
// (static embeddings, sub-ms) retrieves candidates, then a rerank stage
// combines BM25-with-IDF (with light stemming for plural/typo
// tolerance), exact-phrase and title boosts. Lexical BM25 works the
// moment the small index arrives; the ~7.7MB int8 model lazy-loads in
// the background and upgrades results in place.
//
// Confidence rings show CALIBRATED similarity: the index carries the
// corpus's own cross-document (lo) and same-document (hi) cosine
// anchors, and scores map linearly between them — so weak queries show
// genuinely low numbers instead of "best hit = 100".
//
// Filters are committed chips (Zen-browser style): typing "@" or "#"
// offers completions, and only a SELECTED completion becomes a chip
// that stratifies the search — otherwise @/# text is treated as plain
// text. Backspace at the start of the input removes the last chip.
import { embed, parseModelBin } from '../lib/m2v.js';

interface Entry {
  t: string;
  h: string | null;
  u: string;
  s: string;
  x: string;
  g?: string[];
  v: string;
  vec?: Int8Array;
}

interface Model {
  mat: Int8Array;
  scales: Float32Array;
  vocab: Record<string, number>;
  unkId: number;
  dims: number;
}

let index: { dims: number; calib?: { lo: number; hi: number }; entries: Entry[] } | null = null;
let model: Model | null = null;
let modelProgress = 0;
let modelState: 'idle' | 'loading' | 'ready' | 'failed' = 'idle';
let indexPromise: Promise<void> | null = null;

function decodeVec(e: Entry): Int8Array {
  if (!e.vec) {
    const raw = atob(e.v);
    const arr = new Int8Array(raw.length);
    for (let i = 0; i < raw.length; i++) arr[i] = (raw.charCodeAt(i) << 24) >> 24;
    e.vec = arr;
  }
  return e.vec;
}

function loadIndex(): Promise<void> {
  if (!indexPromise) {
    indexPromise = fetch('/search/index.json')
      .then((r) => r.json())
      .then((j) => {
        index = j;
      })
      .catch(() => {
        indexPromise = null;
      });
  }
  return indexPromise;
}

async function loadModel(): Promise<void> {
  if (modelState !== 'idle') return;
  modelState = 'loading';
  try {
    const meta = await (await fetch('/search/vocab.json')).json();
    const res = await fetch('/search/m2v.bin');
    const total = Number(res.headers.get('content-length')) || 8_000_000;
    const reader = res.body!.getReader();
    const parts: Uint8Array[] = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.length;
      modelProgress = Math.min(1, got / total);
      onModelProgress();
    }
    const buf = new Uint8Array(got);
    let off = 0;
    for (const p of parts) {
      buf.set(p, off);
      off += p.length;
    }
    model = {
      ...parseModelBin(buf.buffer, meta.meta),
      vocab: meta.vocab,
      unkId: meta.meta.unkId,
    } as Model;
    modelState = 'ready';
  } catch {
    modelState = 'failed';
  }
  onModelProgress();
}

// ── filters (committed chips) ──

const INTERNAL_SCOPES = ['blog', 'notes', 'research', 'now', 'home'];
const EXTERNAL: Record<string, { name: string; profile: string; search: (q: string) => string }> = {
  x: {
    name: 'X',
    profile: 'https://x.com/kaushikreddyxyz',
    search: (q) => `https://x.com/search?q=${encodeURIComponent(`from:kaushikreddyxyz ${q}`)}`,
  },
  gh: {
    name: 'GitHub',
    profile: 'https://github.com/kaushikreddyxyz',
    search: (q) => `https://github.com/search?q=${encodeURIComponent(`user:kaushikreddyxyz ${q}`)}`,
  },
  lw: {
    name: 'LessWrong',
    profile: 'https://www.lesswrong.com/users/kaushikreddyxyz',
    search: (q) => `https://www.lesswrong.com/search?query=${encodeURIComponent(q)}`,
  },
  hf: {
    name: 'Hugging Face',
    profile: 'https://huggingface.co/kaushikreddyxyz',
    search: (q) => `https://huggingface.co/search/full-text?q=${encodeURIComponent(q)}`,
  },
  scholar: {
    name: 'Google Scholar',
    profile: 'https://scholar.google.com/citations?user=GNC3dEkAAAAJ&hl=en',
    search: (q) =>
      `https://scholar.google.com/scholar?q=${encodeURIComponent(`author:"Kaushik Reddy" ${q}`)}`,
  },
  li: {
    name: 'LinkedIn',
    profile: 'https://linkedin.com/in/kaushikreddyxyz',
    search: () => 'https://linkedin.com/in/kaushikreddyxyz',
  },
};

interface Chip {
  kind: 'scope' | 'tag' | 'external';
  value: string;
}

let chips: Chip[] = [];

function addChip(chip: Chip): void {
  if (chip.kind === 'external') chips = chips.filter((c) => c.kind !== 'external');
  if (!chips.some((c) => c.kind === chip.kind && c.value === chip.value)) chips.push(chip);
}

// The trailing token, only if it looks like a filter being typed.
function pendingToken(raw: string): string | null {
  if (/\s$/.test(raw)) return null;
  const last = raw.split(/\s+/).pop() || '';
  return last.startsWith('@') || last.startsWith('#') ? last : null;
}

// Best completion for a pending filter token ("@n" -> "@notes").
function bestCompletion(pending: string): { token: string; chip: Chip } | null {
  const part = pending.slice(1).toLowerCase();
  if (pending.startsWith('@')) {
    const scope = INTERNAL_SCOPES.find((s) => s.startsWith(part));
    if (scope) return { token: `@${scope}`, chip: { kind: 'scope', value: scope } };
    const ext = Object.keys(EXTERNAL).find((k) => k.startsWith(part));
    if (ext) return { token: `@${ext}`, chip: { kind: 'external', value: ext } };
    return null;
  }
  const tag = knownTags().find((t) => t.startsWith(part));
  return tag ? { token: `#${tag}`, chip: { kind: 'tag', value: tag } } : null;
}

// Inline completion for slash commands ("/ra" -> "/random").
function bestCommand(raw: string): string | null {
  if (!raw.startsWith('/') || /\s/.test(raw)) return null;
  const cmd = COMMANDS.find((c) => c.c.startsWith(raw.toLowerCase()));
  return cmd && cmd.c.length > raw.length ? cmd.c : null;
}

function sectionOf(e: Entry): string {
  const seg = e.u.split('/')[1] || '';
  if (['blog', 'notes', 'research', 'now'].includes(seg)) return seg;
  return e.u === '/' || e.u.startsWith('/#') ? 'home' : seg || 'home';
}

// ── scoring ──

function terms(text: string): string[] {
  return text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 1);
}

// Light stemming so plurals and simple suffixes still match — used only
// until the model is ready; embedding expansion below is strictly better.
function stemOf(t: string): string | null {
  if (t.length < 5) return null;
  if (t.endsWith('ing')) return t.slice(0, -3);
  if (t.endsWith('es')) return t.slice(0, -2);
  if (t.endsWith('s') || t.endsWith('d')) return t.slice(0, -1);
  return null;
}

// Embedding-based query expansion: each query term pulls in its nearest
// vocabulary neighbours ("editing" → "edit", "edits") which contribute to
// BM25 at reduced weight. Subsumes stemming with actual semantics; ~5ms
// per new term against the 29k-row static matrix, cached thereafter.
let rowNorms: Float32Array | null = null;
let vocabTokens: { tok: string; id: number }[] | null = null;
const expCache = new Map<string, { w: string; wt: number }[]>();

function expansionsOf(term: string): { w: string; wt: number }[] {
  if (!model) return [];
  const hit = expCache.get(term);
  if (hit) return hit;
  const { mat, scales, dims, vocab } = model;
  if (!vocabTokens) {
    vocabTokens = Object.entries(vocab)
      .filter(([t]) => /^[a-z]{3,}$/.test(t))
      .map(([tok, id]) => ({ tok, id: id as number }));
  }
  if (!rowNorms) {
    const rows = model.scales.length;
    rowNorms = new Float32Array(rows);
    for (let r = 0; r < rows; r++) {
      let n = 0;
      const off = r * dims;
      for (let d = 0; d < dims; d++) {
        const v = mat[off + d] * scales[r];
        n += v * v;
      }
      rowNorms[r] = Math.sqrt(n) || 1;
    }
  }
  const qv = embed(model, term); // unit-normalized
  const scored: { w: string; sim: number }[] = [];
  for (const { tok, id } of vocabTokens) {
    if (tok === term) continue;
    const off = id * dims;
    let dot = 0;
    for (let d = 0; d < dims; d++) dot += qv[d] * mat[off + d];
    const sim = (dot * scales[id]) / rowNorms[id];
    if (sim >= 0.6) scored.push({ w: tok, sim });
  }
  scored.sort((a, b) => b.sim - a.sim);
  const out = scored.slice(0, 2).map((s) => ({ w: s.w, wt: 0.6 }));
  expCache.set(term, out);
  return out;
}

function countHits(x: string, term: string, cap = 8): number {
  let hits = 0;
  let at = -1;
  while (hits < cap && (at = x.indexOf(term, at + 1)) !== -1) hits++;
  return hits;
}

function variantsOf(term: string): { w: string; wt: number }[] {
  if (model && modelState === 'ready') {
    return [{ w: term, wt: 1 }, ...expansionsOf(term)];
  }
  const stem = stemOf(term);
  return stem ? [{ w: term, wt: 1 }, { w: stem, wt: 0.85 }] : [{ w: term, wt: 1 }];
}

function tf(entry: Entry, variants: { w: string; wt: number }[]): number {
  let best = 0;
  for (const v of variants) best = Math.max(best, v.wt * countHits(entry.x, v.w));
  return best;
}

function bm25(entries: Entry[], qTerms: string[]): number[] {
  const N = entries.length;
  const allVariants = qTerms.map(variantsOf);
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

function calibrate(cosRaw: number): number {
  const { lo, hi } = index?.calib || { lo: 0.15, hi: 0.55 };
  return Math.min(1, Math.max(0, (cosRaw - lo) / (hi - lo)));
}

interface Result {
  entry: Entry;
  score: number;
  conf: number | null; // calibrated absolute confidence, null if lexical-only
}

function runSearch(text: string, scopes: string[], tags: string[], limit = 5): Result[] {
  if (!index) return [];
  let pool = index.entries;
  if (scopes.length) pool = pool.filter((e) => scopes.includes(sectionOf(e)));
  if (tags.length) pool = pool.filter((e) => tags.every((t) => (e.g || []).includes(t)));
  if (pool.length === 0) return [];
  if (!text) {
    const seen = new Set<string>();
    return pool
      .filter((e) => {
        const key = `${e.t}::${e.h || ''}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, limit)
      .map((e) => ({ entry: e, score: 1, conf: null }));
  }

  const qTerms = terms(text);
  const lex = bm25(pool, qTerms);
  const maxLex = Math.max(...lex, 1e-6);

  let ranked: { e: Entry; score: number; cos: number | null }[];
  if (model && modelState === 'ready') {
    const qv = embed(model, text);
    const sem = pool.map((e) => {
      const v = decodeVec(e);
      let dot = 0;
      for (let d = 0; d < index!.dims; d++) dot += qv[d] * v[d];
      return dot / 127;
    });
    const maxSem = Math.max(...sem, 1e-6);
    const depth = Math.max(30, limit * 4);
    const order = pool.map((_, i) => i).sort((a, b) => sem[b] - sem[a]).slice(0, depth);
    const phrase = text.trim().toLowerCase();
    ranked = order.map((i) => {
      const e = pool[i];
      let s = 0.62 * Math.max(0, sem[i] / maxSem) + 0.28 * (lex[i] / maxLex);
      if (qTerms.length >= 2 && e.x.includes(phrase)) s += 0.1;
      if (qTerms.some((t) => e.t.toLowerCase().includes(t))) s += 0.06;
      return { e, score: s, cos: sem[i] };
    });
  } else {
    ranked = pool
      .map((e, i) => ({ e, score: lex[i] / maxLex, cos: null }))
      .filter((r) => r.score > 0);
  }

  ranked.sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  const out: Result[] = [];
  for (const r of ranked) {
    const key = `${r.e.t}::${r.e.h || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      entry: r.e,
      score: r.score,
      conf: r.cos !== null ? calibrate(r.cos) : null,
    });
    if (out.length === limit) break;
  }
  return out;
}

// URL of the full-results page for the current query state.
function seeAllUrl(text: string, scopes: string[], tags: string[]): string {
  const p = new URLSearchParams();
  if (text) p.set('q', text);
  if (scopes.length) p.set('in', scopes.join(','));
  if (tags.length) p.set('tags', tags.join(','));
  return `/search/?${p.toString()}`;
}

// ── UI ──

const QUICK = [
  { t: 'Blog', u: '/blog', s: 'Essays' },
  { t: 'Notes', u: '/notes', s: 'Short, informal notes' },
  { t: 'Research', u: '/research', s: 'Papers and write-ups' },
  { t: 'Now', u: '/now', s: 'What I’m focused on' },
];

type Row =
  | { kind: 'nav'; u: string }
  | { kind: 'external'; url: string }
  | { kind: 'commit'; chip: Chip }
  | { kind: 'run'; run: () => void };

// Slash commands: available when the input starts with "/".
const COMMANDS: { c: string; d: string; make: () => Row }[] = [
  { c: '/blog', d: 'Go to Blog', make: () => ({ kind: 'nav', u: '/blog' }) },
  { c: '/notes', d: 'Go to Notes', make: () => ({ kind: 'nav', u: '/notes' }) },
  { c: '/research', d: 'Go to Research', make: () => ({ kind: 'nav', u: '/research' }) },
  { c: '/now', d: 'Go to Now', make: () => ({ kind: 'nav', u: '/now' }) },
  { c: '/home', d: 'Go home', make: () => ({ kind: 'nav', u: '/' }) },
  {
    c: '/random',
    d: 'Open a random post',
    make: () => ({
      kind: 'run',
      run: () => {
        const docs = [
          ...new Set(
            (index?.entries || [])
              .map((e) => e.u.split('#')[0])
              .filter((u) => /^\/(blog|notes|research)\//.test(u))
          ),
        ];
        if (docs.length) location.assign(docs[Math.floor(Math.random() * docs.length)]);
      },
    }),
  },
  {
    c: '/fonts',
    d: 'Open the font lab',
    make: () => ({
      kind: 'run',
      run: () => (window as any).__fontlabToggle?.(),
    }),
  },
  {
    c: '/copy-link',
    d: 'Copy this page’s URL',
    make: () => ({
      kind: 'run',
      run: () => navigator.clipboard?.writeText(location.href.replace(/[?#].*$/, '')),
    }),
  },
  {
    c: '/email',
    d: 'Email me',
    make: () => ({
      kind: 'run',
      run: () => location.assign('mailto:kr.reddy.kaushik@gmail.com'),
    }),
  },
];

let overlay: HTMLDivElement | null = null;
let input: HTMLInputElement;
let list: HTMLUListElement;
let statusEl: HTMLDivElement;
let progressEl: HTMLDivElement;
let chipsEl: HTMLSpanElement;
let open = false;
let active = 0;
let current: Row[] = [];

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function boldTerms(snippet: string, qTerms: string[]): string {
  let html = esc(snippet);
  for (const t of qTerms) {
    if (t.length < 2) continue;
    html = html.replace(
      new RegExp(`(${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'),
      '<b>$1</b>'
    );
  }
  return html;
}

function ring(pct: number): string {
  const r = 11;
  const C = 2 * Math.PI * r;
  // Mirror + rotate: the arc starts at 12 o'clock and fills
  // counterclockwise in proportion to this result's share of confidence.
  return `<span class="kbar-conf" title="${pct}% of confidence across these results">
    <svg viewBox="0 0 26 26" aria-label="confidence share ${pct}%">
      <circle class="ring-bg" cx="13" cy="13" r="${r}"></circle>
      <circle class="ring-fg" cx="13" cy="13" r="${r}"
        stroke-dasharray="${((pct / 100) * C).toFixed(2)} ${C.toFixed(2)}"
        transform="rotate(-90 13 13) translate(26 0) scale(-1 1)"></circle>
      <text class="ring-num" x="13" y="16" text-anchor="middle">${pct}</text>
    </svg>
  </span>`;
}

// Distribute confidence across the shown results so the numbers sum to
// exactly 100 — "which of these should I click". Softmax over calibrated
// similarities: sharp when there's a clear winner, near-uniform when all
// results are equally (ir)relevant. Largest-remainder rounding keeps the
// sum at 100.
function shares(confs: number[]): number[] {
  const T = 0.18;
  const exps = confs.map((c) => Math.exp(c / T));
  const sum = exps.reduce((a, b) => a + b, 0) || 1;
  const raw = exps.map((e) => (e / sum) * 100);
  const floors = raw.map(Math.floor);
  let left = 100 - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((v, i) => ({ frac: v - floors[i], i }))
    .sort((a, b) => b.frac - a.frac);
  for (let k = 0; k < order.length && left > 0; k++, left--) floors[order[k].i]++;
  return floors;
}

function chipLabel(c: Chip): string {
  return c.kind === 'tag' ? `#${c.value}` : `@${c.value}`;
}

function renderChips(): void {
  chipsEl.innerHTML = chips
    .map(
      (c, i) =>
        `<span class="kbar-chip kbar-chip-live${c.kind === 'external' ? ' is-ext' : ''}">${esc(
          chipLabel(c)
        )}${c.kind === 'external' ? ' ↗' : ''}<button type="button" data-chip="${i}" aria-label="Remove ${esc(
          chipLabel(c)
        )}">×</button></span>`
    )
    .join('');
}

function buildUI(): void {
  if (overlay) return;
  overlay = document.createElement('div');
  overlay.className = 'kbar-overlay';
  overlay.innerHTML = `
    <div class="kbar" role="dialog" aria-modal="true" aria-label="Search">
      <div class="kbar-progress"><span></span></div>
      <div class="kbar-inputrow">
        <span class="kbar-chiprow"></span>
        <input class="kbar-input" type="text" autocomplete="off" spellcheck="false"
               placeholder="Search — try #tag, @notes, /commands…" aria-label="Search" />
      </div>
      <div class="kbar-status" aria-live="polite"></div>
      <div class="kbar-banner" hidden></div>
      <ul class="kbar-results" role="listbox"></ul>
      <div class="kbar-hints"><span>↑↓ navigate</span><span>↵ open</span><span>tab commit filter</span><span>esc close</span></div>
    </div>`;
  document.body.appendChild(overlay);
  input = overlay.querySelector('.kbar-input')!;
  list = overlay.querySelector('.kbar-results')!;
  statusEl = overlay.querySelector('.kbar-status')!;
  progressEl = overlay.querySelector('.kbar-progress')!;
  chipsEl = overlay.querySelector('.kbar-chiprow')!;

  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) closePalette();
  });
  chipsEl.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('[data-chip]') as HTMLElement | null;
    if (btn) {
      chips.splice(Number(btn.dataset.chip), 1);
      renderChips();
      render();
      input.focus();
    }
  });
  const commitPending = (): boolean => {
    const pending = pendingToken(input.value);
    const best = pending ? bestCompletion(pending) : null;
    if (!best) return false;
    addChip(best.chip);
    const parts = input.value.split(/\s+/);
    parts.pop();
    input.value = parts.join(' ') + (parts.length ? ' ' : '');
    renderChips();
    render();
    return true;
  };

  let deb: ReturnType<typeof setTimeout>;
  let deleting = false;
  input.addEventListener('input', () => {
    // Inline autocomplete (Zen-style): fill the rest of the best filter
    // completion and keep it selected, so typing replaces it and Tab
    // accepts it. Suppressed while deleting.
    if (!deleting && input.selectionStart === input.value.length) {
      const pending = pendingToken(input.value);
      const cmdFull = bestCommand(input.value);
      if (pending && pending.length > 1) {
        const best = bestCompletion(pending);
        if (best && best.token.length > pending.length && best.token.startsWith(pending)) {
          const base = input.value;
          input.value = base + best.token.slice(pending.length);
          input.setSelectionRange(base.length, input.value.length);
        }
      } else if (cmdFull && input.value.length > 1) {
        const base = input.value;
        input.value = cmdFull;
        input.setSelectionRange(base.length, cmdFull.length);
      }
    }
    deleting = false;
    clearTimeout(deb);
    deb = setTimeout(render, 90);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Backspace' || e.key === 'Delete') deleting = true;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = list.children.length;
      if (n) {
        active = (active + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
        paintActive();
      }
    } else if (e.key === 'Enter' && current[active]) {
      activateRow(current[active], e.metaKey || e.ctrlKey);
    } else if (e.key === 'Tab') {
      // Accept the inline completion / commit the pending filter.
      if (!commitPending()) {
        const firstCommit = current.findIndex((r) => r.kind === 'commit');
        if (firstCommit !== -1) {
          e.preventDefault();
          activateRow(
            current[active]?.kind === 'commit' ? current[active] : current[firstCommit],
            false
          );
        }
      } else {
        e.preventDefault();
      }
    } else if (
      e.key === ' ' &&
      input.selectionEnd === input.value.length &&
      input.selectionStart !== null &&
      input.selectionStart < (input.selectionEnd ?? 0)
    ) {
      // A ghost completion is highlighted: space commits it, same as Tab.
      if (commitPending()) e.preventDefault();
    } else if (
      e.key === 'Backspace' &&
      input.selectionStart === 0 &&
      input.selectionEnd === 0 &&
      chips.length
    ) {
      e.preventDefault();
      chips.pop();
      renderChips();
      render();
    }
  });
}

function activateRow(row: Row, newTab: boolean): void {
  if (row.kind === 'run') {
    row.run();
    closePalette();
    return;
  }
  if (row.kind === 'commit') {
    addChip(row.chip);
    // remove the pending token from the input
    const parts = input.value.split(/\s+/);
    parts.pop();
    input.value = parts.join(' ') + (parts.length ? ' ' : '');
    renderChips();
    render();
    input.focus();
    return;
  }
  if (row.kind === 'external') {
    window.open(row.url, '_blank', 'noopener');
    closePalette();
    return;
  }
  try {
    sessionStorage.setItem('kbar-flash', row.u);
  } catch {}
  if (newTab) window.open(row.u, '_blank');
  else {
    const [path] = row.u.split('#');
    location.assign(row.u);
    if (path === location.pathname) flashTarget(row.u);
  }
  closePalette();
}

function paintActive(): void {
  Array.from(list.children).forEach((li, i) => {
    li.classList.toggle('active', i === active);
    li.setAttribute('aria-selected', i === active ? 'true' : 'false');
  });
  (list.children[active] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' });
  input.setAttribute('aria-activedescendant', `kbar-opt-${active}`);
}

function statusText(extra = ''): string {
  let base: string;
  if (modelState === 'ready') base = 'Semantic search';
  else if (modelState === 'loading')
    base = `Keyword search — semantic model loading ${Math.round(modelProgress * 100)}%`;
  else if (modelState === 'failed') base = 'Keyword search';
  else base = 'Keyword search — semantic model queued';
  return base + extra;
}

function onModelProgress(): void {
  if (!open || !overlay) return;
  statusEl.textContent = statusText();
  const bar = progressEl.querySelector('span') as HTMLSpanElement;
  if (modelState === 'loading') {
    progressEl.classList.add('determinate');
    bar.style.width = `${Math.round(modelProgress * 100)}%`;
  } else {
    progressEl.classList.remove('determinate');
    bar.style.width = '';
    if (modelState === 'ready' && (input.value.trim() || chips.length)) render();
  }
}

function knownTags(): string[] {
  if (!index) return [];
  const s = new Set<string>();
  index.entries.forEach((e) => (e.g || []).forEach((t) => s.add(t)));
  return [...s].sort();
}

function rowHTML(i: number, title: string, snippet: string, right: string, crumb = ''): string {
  return `
    <li class="kbar-item" role="option" id="kbar-opt-${i}">
      <div class="kbar-main">
        <span class="kbar-title">${title}${crumb}</span>
        <span class="kbar-snippet">${snippet}</span>
      </div>
      ${right}
    </li>`;
}

function render(): void {
  const raw = input.value;
  const pending = pendingToken(raw);
  // Text = everything typed except a filter-in-progress; uncommitted @/#
  // tokens elsewhere are treated as plain text.
  const text = (pending ? raw.slice(0, raw.length - pending.length) : raw)
    .replace(/[@#]/g, ' ')
    .trim();
  const scopes = chips.filter((c) => c.kind === 'scope').map((c) => c.value);
  const tags = chips.filter((c) => c.kind === 'tag').map((c) => c.value);
  const externalChip = chips.find((c) => c.kind === 'external');

  active = 0;
  const rows: Row[] = [];
  const html: string[] = [];

  // slash-command mode
  if (raw.startsWith('/') && !/\s/.test(raw.trim())) {
    const part = raw.trim().toLowerCase();
    COMMANDS.filter((c) => c.c.startsWith(part)).forEach((c) => {
      rows.push(c.make());
      html.push(
        rowHTML(
          rows.length - 1,
          `<span class="kbar-cmd">${esc(c.c)}</span>`,
          esc(c.d),
          '<span class="kbar-kind">↵</span>'
        )
      );
    });
    if (rows.length) {
      current = rows;
      list.innerHTML = html.join('');
      statusEl.textContent = 'Commands';
      setBanner(null);
      wireRows();
      paintActive();
      return;
    }
  }

  // completion suggestions for a filter being typed
  if (pending) {
    if (pending.startsWith('@')) {
      const part = pending.slice(1).toLowerCase();
      const cands = [
        ...INTERNAL_SCOPES.map((s) => ({
          chip: { kind: 'scope', value: s } as Chip,
          d: `Search ${s} only`,
        })),
        ...Object.entries(EXTERNAL).map(([k, v]) => ({
          chip: { kind: 'external', value: k } as Chip,
          d: `Search my ${v.name}`,
        })),
      ].filter((x) => x.chip.value.startsWith(part));
      cands.slice(0, 7).forEach((x) => {
        rows.push({ kind: 'commit', chip: x.chip });
        html.push(
          rowHTML(
            rows.length - 1,
            `<span class="kbar-cmd">${esc(chipLabel(x.chip))}</span>`,
            esc(x.d),
            '<span class="kbar-kind">tab</span>'
          )
        );
      });
    } else {
      const part = pending.slice(1).toLowerCase();
      knownTags()
        .filter((t) => t.startsWith(part))
        .slice(0, 7)
        .forEach((t) => {
          rows.push({ kind: 'commit', chip: { kind: 'tag', value: t } });
          html.push(
            rowHTML(
              rows.length - 1,
              `<span class="kbar-cmd">#${esc(t)}</span>`,
              'Filter by tag',
              '<span class="kbar-kind">tab</span>'
            )
          );
        });
    }
  }

  // external chip: action row using the free text
  if (externalChip) {
    const ext = EXTERNAL[externalChip.value];
    const url = text ? ext.search(text) : ext.profile;
    rows.push({ kind: 'external', url });
    html.push(
      rowHTML(
        rows.length - 1,
        text ? `Search ${esc(ext.name)} for “${esc(text)}”` : `Open my ${esc(ext.name)}`,
        esc(url),
        '<span class="kbar-kind">↗</span>'
      )
    );
  }

  let weak = false;
  if (!raw.trim() && chips.length === 0) {
    QUICK.forEach((r) => {
      rows.push({ kind: 'nav', u: r.u });
      html.push(rowHTML(rows.length - 1, esc(r.t), esc(r.s), '<span class="kbar-kind">page</span>'));
    });
  } else if (!externalChip && (text || scopes.length || tags.length)) {
    if (!index) {
      html.push('<li class="kbar-empty">Loading index…</li>');
      loadIndex().then(() => open && render());
    } else {
      const results = runSearch(text, scopes, tags);
      const qTerms = terms(text);
      if (results.length === 0 && rows.length === 0) {
        html.push(`<li class="kbar-empty">No matches for “${esc(raw.trim())}”.</li>`);
      }
      // No-BS tiers: if nothing on the site genuinely associates with the
      // query, say so plainly instead of dressing up noise; borderline
      // matches get an explicit "weak" banner.
      const semantic = results.length > 0 && results[0].conf !== null;
      const topConf = semantic ? (results[0].conf as number) : 1;
      const noMatch = semantic && topConf < 0.22;
      weak = semantic && !noMatch && topConf < 0.35;
      if (noMatch) {
        setBanner(
          `Nothing on this site really matches <b>“${esc(text)}”</b> — no result associates strongly.`
        );
      } else if (weak) {
        setBanner('Only weak matches — nothing associates strongly with this query.');
      } else {
        setBanner(null);
      }
      const shown = noMatch ? [] : results;
      const pcts = semantic ? shares(shown.map((r) => r.conf as number)) : [];
      shown.forEach((r, ri) => {
        rows.push({ kind: 'nav', u: r.entry.u });
        html.push(
          rowHTML(
            rows.length - 1,
            esc(r.entry.t),
            boldTerms(r.entry.s, qTerms),
            semantic ? ring(pcts[ri]) : '',
            r.entry.h ? `<span class="kbar-crumb"> › ${esc(r.entry.h)}</span>` : ''
          )
        );
      });
      // escape hatches: full results page, and browse links for active
      // scopes/tags — so a dead-end search always has a next step.
      if (text) {
        rows.push({ kind: 'nav', u: seeAllUrl(text, scopes, tags) });
        html.push(
          `<li class="kbar-item kbar-more" role="option" id="kbar-opt-${rows.length - 1}">
             See all results for “${esc(text)}” <span class="kbar-more-arrow">→</span>
           </li>`
        );
      }
      scopes.forEach((s) => {
        rows.push({ kind: 'nav', u: `/${s === 'home' ? '' : s}` });
        html.push(
          `<li class="kbar-item kbar-more" role="option" id="kbar-opt-${rows.length - 1}">
             Browse all of ${esc(s[0].toUpperCase() + s.slice(1))} <span class="kbar-more-arrow">→</span>
           </li>`
        );
      });
      tags.forEach((t) => {
        rows.push({ kind: 'nav', u: `/tags/${encodeURIComponent(t)}/` });
        html.push(
          `<li class="kbar-item kbar-more" role="option" id="kbar-opt-${rows.length - 1}">
             Browse everything tagged #${esc(t)} <span class="kbar-more-arrow">→</span>
           </li>`
        );
      });
    }
  }

  current = rows;
  list.innerHTML = html.join('');
  statusEl.textContent = statusText();
  if (!raw.trim() && chips.length === 0) setBanner(null);
  wireRows();
  paintActive();
}

function setBanner(msg: string | null): void {
  const banner = overlay?.querySelector('.kbar-banner') as HTMLDivElement | null;
  if (!banner) return;
  if (msg) {
    banner.innerHTML = msg;
    banner.hidden = false;
  } else {
    banner.hidden = true;
  }
}

function wireRows(): void {
  Array.from(list.children).forEach((li, i) => {
    li.addEventListener('mouseenter', () => {
      active = i;
      paintActive();
    });
    li.addEventListener('mousedown', (e) => e.preventDefault());
    li.addEventListener('click', () => current[i] && activateRow(current[i], false));
  });
}

// ── arrival flash ──

function flashTarget(u: string): void {
  const hash = u.split('#')[1];
  const el = hash ? document.getElementById(hash) : document.querySelector('main h1');
  if (!el) return;
  el.classList.remove('flash-target');
  void (el as HTMLElement).offsetWidth;
  el.classList.add('flash-target');
  setTimeout(() => el.classList.remove('flash-target'), 1800);
}

try {
  const pendingFlash = sessionStorage.getItem('kbar-flash');
  if (pendingFlash) {
    const [path] = pendingFlash.split('#');
    if (path === location.pathname) {
      sessionStorage.removeItem('kbar-flash');
      setTimeout(() => flashTarget(pendingFlash), 150);
    }
  }
} catch {}

// ── open/close & shortcuts ──

function openPalette(): void {
  buildUI();
  open = true;
  overlay!.classList.add('open');
  document.body.style.overflow = 'hidden';
  input.value = '';
  chips = [];
  renderChips();
  render();
  input.focus();
  loadIndex();
  loadModel();
}

function closePalette(): void {
  if (!overlay) return;
  open = false;
  overlay.classList.remove('open');
  document.body.style.overflow = '';
}

document.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement;
  const typing =
    t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    open ? closePalette() : openPalette();
  } else if (e.key === '/' && !typing && !open) {
    e.preventDefault();
    openPalette();
  } else if (e.key === 'Escape' && open) {
    closePalette();
  }
});

document.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest('[data-open-search]');
  if (btn) {
    e.preventDefault();
    openPalette();
  }
});

// Platform-aware shortcut label (⌘K on Mac, Ctrl K elsewhere — the
// handler itself accepts either modifier everywhere).
const isMac = /Mac|iPhone|iPad/i.test(
  (navigator as any).userAgentData?.platform || navigator.platform || ''
);
document.querySelectorAll('.nav-search kbd').forEach((k) => {
  k.textContent = isMac ? '⌘K' : 'Ctrl K';
});

// ── full results page (/search) ──

function initSearchPage(): void {
  const root = document.getElementById('search-page');
  if (!root) return;
  const spInput = document.getElementById('sp-input') as HTMLInputElement;
  const spStatus = document.getElementById('sp-status')!;
  const spResults = document.getElementById('sp-results')!;
  const params = new URLSearchParams(location.search);
  const scopes = (params.get('in') || '').split(',').filter(Boolean);
  const tags = (params.get('tags') || '').split(',').filter(Boolean);
  spInput.value = params.get('q') || '';

  const label = [
    ...scopes.map((s) => `@${s}`),
    ...tags.map((t) => `#${t}`),
  ].join(' ');

  const paint = () => {
    if (!index) {
      spStatus.textContent = 'Loading index…';
      return;
    }
    const text = spInput.value.trim();
    const results = runSearch(text, scopes, tags, 50);
    const qTerms = terms(text);
    spStatus.textContent =
      `${results.length} result${results.length === 1 ? '' : 's'}` +
      (label ? ` in ${label}` : '') +
      (modelState === 'ready' ? ' · semantic' : ' · keyword');
    spResults.innerHTML = results
      .map(
        (r) => `
        <li class="sp-item">
          <a href="${esc(r.entry.u)}">
            <span class="kbar-title">${esc(r.entry.t)}${
              r.entry.h ? `<span class="kbar-crumb"> › ${esc(r.entry.h)}</span>` : ''
            }</span>
            <span class="kbar-snippet">${boldTerms(r.entry.s, qTerms)}</span>
          </a>
          ${r.conf !== null ? ring(Math.round(r.conf * 100)) : ''}
        </li>`
      )
      .join('');
  };

  let deb: ReturnType<typeof setTimeout>;
  spInput.addEventListener('input', () => {
    clearTimeout(deb);
    deb = setTimeout(paint, 120);
  });

  Promise.resolve(loadIndex()).then(paint);
  loadModel().then(paint);
  spInput.focus();
}
initSearchPage();

// Warm-up is lazy for real: wait a minimum delay AFTER load, then wait
// for browser idle (requestIdleCallback's timeout is a deadline, not a
// delay — without the outer timer the fetch would start ~immediately).
const lazily = (fn: () => void, minDelay: number) =>
  setTimeout(
    () =>
      'requestIdleCallback' in window
        ? (window as any).requestIdleCallback(fn, { timeout: 4000 })
        : fn(),
    minDelay
  );
lazily(() => loadIndex(), 2000);
const saveData = (navigator as any).connection?.saveData === true;
if (!saveData) lazily(() => loadModel(), 6000);
