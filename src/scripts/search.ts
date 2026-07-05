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
import { toast } from './toast';

interface Entry {
  t: string;
  h: string | null;
  u: string;
  o: string; // original-case chunk text (excerpts render from this)
  g?: string[];
  d?: string | null;
  v: string;
  vec?: Int8Array;
  x: string; // derived: lowercase search text
  s: string; // derived: short snippet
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

// Search MODES (not rankings): smart (embedding + rerank), keyword
// (BM25), grep (literal/regex). Shared by the palette and /search page,
// persisted, and switched via grep.app-style icons in the bar itself.
type SearchMode = 'smart' | 'grep';
let searchMode: SearchMode = 'smart';
try {
  // legacy 'keyword' folds into smart: smart already IS keyword ranking
  // until the model arrives, and blends it afterwards
  if (localStorage.getItem('search-mode') === 'grep') searchMode = 'grep';
} catch {}
function setMode(m: SearchMode): void {
  searchMode = m;
  try {
    localStorage.setItem('search-mode', m);
  } catch {}
}

const grepOpts = { regex: false, case: false, word: false };

function buildGrepRegex(text: string): RegExp | null {
  let src = grepOpts.regex ? text : text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (grepOpts.word) src = `\\b(?:${src})\\b`;
  try {
    return new RegExp(src, grepOpts.case ? 'g' : 'gi');
  } catch {
    return null;
  }
}

// In-bar mode icons: VS Code codicons (sparkle.svg, regex.svg), used verbatim.
const ICON_SPARKLE =
  '<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M5.46524 9.82962C5.62134 9.94037 5.80806 9.99974 5.99946 9.99948C6.19151 10.0003 6.37897 9.94082 6.53546 9.82948C6.69223 9.71378 6.81095 9.55398 6.87646 9.37048L7.22346 8.30348C7.3077 8.05191 7.44906 7.82327 7.63646 7.63548C7.82305 7.44851 8.05078 7.30776 8.30146 7.22448L9.38746 6.87148C9.56665 6.80759 9.72173 6.68989 9.83146 6.53448C9.94145 6.37908 10.0005 6.19337 10.0005 6.00298C10.0005 5.81259 9.94145 5.62689 9.83146 5.47148C9.71293 5.30613 9.54426 5.18339 9.35046 5.12148L8.28146 4.77548C8.02989 4.69238 7.80123 4.55163 7.61371 4.36447C7.4262 4.1773 7.28503 3.9489 7.20146 3.69748L6.84846 2.61348C6.78519 2.43423 6.66777 2.27908 6.51246 2.16948C6.35557 2.06133 6.16951 2.00342 5.97896 2.00342C5.78841 2.00342 5.60235 2.06133 5.44546 2.16948C5.28572 2.28196 5.16594 2.44237 5.10346 2.62748L4.74846 3.71748C4.66476 3.96155 4.52691 4.18351 4.34524 4.36673C4.16358 4.54996 3.9428 4.6897 3.69946 4.77548L2.61546 5.12648C2.43437 5.19048 2.27775 5.30937 2.16743 5.4666C2.05712 5.62383 1.99859 5.81155 2.00003 6.00361C2.00146 6.19568 2.06277 6.38251 2.17541 6.53808C2.28806 6.69364 2.44643 6.81019 2.62846 6.87148L3.69546 7.21848C3.94767 7.30297 4.17673 7.44506 4.36446 7.63348C4.41519 7.6837 4.46262 7.73715 4.50646 7.79348C4.62481 7.94615 4.71614 8.11797 4.77646 8.30148L5.12846 9.38148C5.19143 9.56222 5.30914 9.71886 5.46524 9.82962ZM4.00746 6.26448L3.15246 5.99948L4.01646 5.71848C4.41071 5.58184 4.76826 5.35637 5.06146 5.05948C5.35281 4.76039 5.57294 4.39943 5.70546 4.00348L5.97046 3.14448L6.25046 4.00648C6.38349 4.40638 6.60809 4.76969 6.90636 5.06744C7.20463 5.36519 7.56833 5.58915 7.96846 5.72148L8.84846 5.99048L7.98746 6.27048C7.58707 6.40272 7.22321 6.62691 6.92505 6.92507C6.62689 7.22324 6.4027 7.58709 6.27046 7.98748L6.00546 8.84448L5.72646 7.98548C5.63026 7.69329 5.48483 7.41968 5.29646 7.17648C5.22699 7.08766 5.15254 7.00286 5.07346 6.92248C4.7738 6.62366 4.4089 6.39842 4.00746 6.26448ZM10.5344 13.8515C10.6703 13.9477 10.8328 13.9994 10.9994 13.9995C11.1642 13.998 11.3245 13.9456 11.4584 13.8495C11.5979 13.751 11.7029 13.611 11.7584 13.4495L12.0064 12.6875C12.0595 12.529 12.1485 12.385 12.2664 12.2665C12.3837 12.148 12.5277 12.0592 12.6864 12.0075L13.4584 11.7555C13.6161 11.701 13.7528 11.5985 13.8494 11.4625C13.9227 11.3595 13.9706 11.2405 13.9891 11.1154C14.0076 10.9903 13.9962 10.8626 13.9558 10.7428C13.9154 10.623 13.8472 10.5144 13.7567 10.4261C13.6662 10.3377 13.5561 10.272 13.4354 10.2345L12.6714 9.98548C12.5132 9.93291 12.3695 9.8443 12.2514 9.72663C12.1334 9.60896 12.0444 9.46547 11.9914 9.30748L11.7394 8.53348C11.685 8.37623 11.5825 8.24011 11.4464 8.14448C11.3443 8.07153 11.2266 8.02359 11.1026 8.00453C10.9787 7.98547 10.8519 7.99582 10.7327 8.03475C10.6135 8.07369 10.5051 8.1401 10.4163 8.22865C10.3274 8.31719 10.2607 8.42538 10.2214 8.54448L9.97435 9.30648C9.92207 9.46413 9.83452 9.60777 9.71835 9.72648C9.60382 9.84272 9.46428 9.9313 9.31035 9.98548L8.53435 10.2385C8.41689 10.2793 8.31057 10.347 8.22382 10.4361C8.13708 10.5252 8.0723 10.6333 8.03464 10.7518C7.99698 10.8704 7.98746 10.996 8.00686 11.1189C8.02625 11.2417 8.07401 11.3583 8.14635 11.4595C8.24456 11.5993 8.38462 11.7044 8.54635 11.7595L9.30935 12.0065C9.46821 12.0599 9.61262 12.1492 9.73135 12.2675C9.84958 12.3857 9.93801 12.5304 9.98935 12.6895L10.2424 13.4635C10.2971 13.6199 10.3992 13.7555 10.5344 13.8515ZM9.62035 11.0585L9.44235 10.9995L9.62635 10.9355C9.92811 10.8305 10.2018 10.6578 10.4264 10.4305C10.6528 10.2015 10.8238 9.92374 10.9264 9.61848L10.9844 9.44048L11.0434 9.62148C11.1453 9.92819 11.3175 10.2069 11.5461 10.4353C11.7748 10.6638 12.0536 10.8357 12.3604 10.9375L12.5554 11.0005L12.3754 11.0595C12.068 11.1617 11.7888 11.3344 11.5601 11.5637C11.3314 11.7931 11.1596 12.0728 11.0584 12.3805L10.9994 12.5615L10.9414 12.3805C10.84 12.0721 10.6676 11.7919 10.4382 11.5623C10.2088 11.3326 9.92863 11.1601 9.62035 11.0585Z"/></svg>';
const ICON_REGEX =
  '<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M11.498 5H9.705L10.973 3.732C11.168 3.537 11.168 3.22 10.973 3.025C10.778 2.83 10.461 2.83 10.266 3.025L8.998 4.293V2.5C8.998 2.224 8.774 2 8.498 2C8.222 2 7.998 2.224 7.998 2.5V4.293L6.73 3.025C6.535 2.83 6.218 2.83 6.023 3.025C5.828 3.22 5.828 3.537 6.023 3.732L7.291 5H5.498C5.222 5 4.998 5.224 4.998 5.5C4.998 5.776 5.222 6 5.498 6H7.291L6.023 7.268C5.828 7.463 5.828 7.78 6.023 7.975C6.121 8.073 6.249 8.121 6.377 8.121C6.505 8.121 6.633 8.072 6.731 7.975L7.999 6.707V8.5C7.999 8.776 8.223 9 8.499 9C8.775 9 8.999 8.776 8.999 8.5V6.707L10.267 7.975C10.365 8.073 10.493 8.121 10.621 8.121C10.749 8.121 10.877 8.072 10.975 7.975C11.17 7.78 11.17 7.463 10.975 7.268L9.707 6H11.5C11.776 6 12 5.776 12 5.5C12 5.224 11.776 5 11.5 5H11.498ZM5 12C5 12.552 4.552 13 4 13C3.448 13 3 12.552 3 12C3 11.448 3.448 11 4 11C4.552 11 5 11.448 5 12Z"/></svg>';

function modeBarHTML(): string {
  return `<span class="kbar-modes" role="group" aria-label="Search mode">
    <button type="button" data-gopt="case" class="kbar-mode" title="Match case" aria-label="Match case">Aa</button>
    <button type="button" data-gopt="word" class="kbar-mode" title="Whole words" aria-label="Whole words"><u>ab</u></button>
    <button type="button" data-gopt="regex" class="kbar-mode" title="Regular expression" aria-label="Regular expression">.*</button>
    <span class="kbar-mode-sep"></span>
    <button type="button" data-mode="smart" class="kbar-mode" title="Smart search (/smart)" aria-label="Smart search">${ICON_SPARKLE}</button>
    <button type="button" data-mode="grep" class="kbar-mode" title="Grep (/grep)" aria-label="Grep">${ICON_REGEX}</button>
  </span>`;
}

function wireModeBar(container: HTMLElement, onChange: () => void): () => void {
  const paint = () => {
    container.querySelectorAll('[data-mode]').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.mode === searchMode);
    });
    container.querySelectorAll('[data-gopt]').forEach((b) => {
      const k = (b as HTMLElement).dataset.gopt as keyof typeof grepOpts;
      b.classList.toggle('active', grepOpts[k]);
      (b as HTMLButtonElement).hidden = searchMode !== 'grep';
    });
    const sep = container.querySelector('.kbar-mode-sep') as HTMLElement | null;
    if (sep) sep.hidden = searchMode !== 'grep';
  };
  container.addEventListener('click', (e) => {
    const mb = (e.target as HTMLElement).closest('[data-mode]') as HTMLElement | null;
    const gb = (e.target as HTMLElement).closest('[data-gopt]') as HTMLElement | null;
    if (mb) setMode(mb.dataset.mode as SearchMode);
    else if (gb) {
      const k = gb.dataset.gopt as keyof typeof grepOpts;
      grepOpts[k] = !grepOpts[k];
    } else return;
    paint();
    onChange();
  });
  paint();
  return paint;
}

// Ghost-completion helpers: the highlighted suffix (plus its trailing
// space) is not "typed" until accepted.
function hasGhost(el: HTMLInputElement): boolean {
  return (
    el.selectionEnd === el.value.length &&
    el.selectionStart !== null &&
    (el.selectionStart ?? 0) > 0 && // select-all (e.g. restored query) is not a ghost
    (el.selectionStart ?? 0) < (el.selectionEnd ?? 0)
  );
}
function typedOf(el: HTMLInputElement): string {
  return hasGhost(el) ? el.value.slice(0, el.selectionStart!) : el.value;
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

function loadIndex(): Promise<void> {
  if (!indexPromise) {
    indexPromise = fetch('/search/index.json')
      .then((r) => r.json())
      .then((j) => {
        j.entries.forEach((e: Entry) => {
          e.x = `${e.t} ${e.h || ''} ${e.o}`.toLowerCase();
          e.s = e.o.slice(0, 180);
        });
        index = j;
      })
      .catch(() => {
        indexPromise = null;
      });
  }
  return indexPromise;
}

// ── grep-style excerpts: matched fragments of the original text ──

function findMatches(o: string, regexes: RegExp[]): { i: number; len: number }[] {
  const hits: { i: number; len: number }[] = [];
  for (const re of regexes) {
    for (const m of o.matchAll(re)) {
      hits.push({ i: m.index ?? 0, len: Math.max(m[0].length, 1) });
      if (hits.length > 40) break;
    }
  }
  return hits.sort((a, b) => a.i - b.i);
}

function excerptsOf(o: string, regexes: RegExp[], max = 3): string[] {
  const hits = findMatches(o, regexes);
  const out: string[] = [];
  let last = -1;
  for (const h of hits) {
    if (h.i < last) continue;
    let a = Math.max(0, h.i - 70);
    let b = Math.min(o.length, h.i + h.len + 90);
    while (a > 0 && !/\s/.test(o[a])) a--;
    while (b < o.length && !/\s/.test(o[b])) b++;
    out.push((a > 0 ? '… ' : '') + o.slice(a, b).trim() + (b < o.length ? ' …' : ''));
    last = b;
    if (out.length === max) break;
  }
  return out;
}

function markMatches(fragment: string, regexes: RegExp[]): string {
  if (!regexes.length) return esc(fragment);
  // single combined pass so a match can never land inside inserted tags
  const flags = regexes.some((r) => r.flags.includes('i')) ? 'gi' : 'g';
  let combined: RegExp;
  try {
    combined = new RegExp(regexes.map((r) => `(?:${r.source})`).join('|'), flags);
  } catch {
    return esc(fragment);
  }
  let out = '';
  let last = 0;
  for (const m of fragment.matchAll(combined)) {
    if (!m[0]) continue;
    const i = m.index ?? 0;
    out += esc(fragment.slice(last, i)) + '<mark>' + esc(m[0]) + '</mark>';
    last = i + m[0].length;
  }
  return out + esc(fragment.slice(last));
}

function termRegexes(qTerms: string[]): RegExp[] {
  return qTerms
    .filter((t) => t.length > 1)
    .map((t) => new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'));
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
  if (model && modelState === 'ready' && searchMode === 'smart') {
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
  | { kind: 'run'; run: () => void; keep?: boolean };

// BibTeX for the current page (title/date/url are already in the DOM).
function copyBibtex(): void {
  const title =
    document.querySelector('.post-header h1')?.textContent?.trim() ||
    document.title.replace(/ — Kaushik Reddy$/, '');
  const dt = document.querySelector('.post-meta time')?.getAttribute('datetime');
  const year = dt ? dt.slice(0, 4) : String(new Date().getFullYear());
  const slug = (location.pathname.split('/').filter(Boolean).pop() || 'site').replace(
    /[^a-z0-9]/gi,
    ''
  );
  const bib = `@misc{reddy${year}${slug},
  author = {Reddy, Kaushik},
  title = {${title}},
  year = {${year}},
  howpublished = {\\url{https://kaushikreddy.xyz${location.pathname}}}
}`;
  navigator.clipboard?.writeText(bib);
  toast('Copied BibTeX');
}

// Slash commands are ACTIONS only; anything that merely moves you
// somewhere lives in the @ command space (which doubles as focused
// search). Available when the input starts with "/".
const COMMANDS: { c: string; d: string; make: () => Row }[] = [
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
      run: () => {
        navigator.clipboard?.writeText(location.href.replace(/[?#].*$/, ''));
        toast('Copied link');
      },
    }),
  },
  {
    c: '/email',
    d: 'Copy my email address',
    make: () => ({
      kind: 'run',
      run: () => {
        navigator.clipboard?.writeText('kr.reddy.kaushik@gmail.com');
        toast('Copied email');
      },
    }),
  },
  { c: '/cite', d: 'Copy BibTeX for this page', make: () => ({ kind: 'run', run: copyBibtex }) },
  {
    c: '/grep',
    d: 'Switch to grep mode',
    make: () => ({ kind: 'run', keep: true, run: () => switchPaletteMode('grep') }),
  },
  {
    c: '/smart',
    d: 'Switch to smart search',
    make: () => ({ kind: 'run', keep: true, run: () => switchPaletteMode('smart') }),
  },
  {
    c: '/md',
    d: 'Open this page as Markdown (new tab)',
    make: () => ({
      kind: 'run',
      run: () => {
        const m = location.pathname.match(/^\/(blog|notes|research)\/([^/]+)\/?$/);
        const raw = m
          ? `/raw/${m[1]}/${m[2]}.md`
          : location.pathname === '/'
            ? '/raw/pages/home.md'
            : location.pathname.startsWith('/now')
              ? '/raw/pages/now.md'
              : null;
        if (raw) window.open(raw, '_blank', 'noopener');
      },
    }),
  },
  {
    c: '/sudo',
    d: 'Execute with elevated privileges',
    make: () => ({
      kind: 'run',
      keep: true,
      run: () =>
        setBanner('kaushik is not in the sudoers file. This incident will be reported.'),
    }),
  },
  {
    c: '/latest',
    d: 'Open the newest post',
    make: () => ({
      kind: 'run',
      run: () => {
        const docs = new Map<string, string>();
        (index?.entries || []).forEach((e) => {
          const u = e.u.split('#')[0];
          if (/^\/(blog|notes|research)\//.test(u) && e.d) {
            if (!docs.has(u) || e.d > docs.get(u)!) docs.set(u, e.d);
          }
        });
        const best = [...docs.entries()].sort((a, b) => (a[1] < b[1] ? 1 : -1))[0];
        if (best) location.assign(best[0]);
      },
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
// Un-executed query text survives close/reopen (chips do not); it comes
// back selected so one keystroke replaces it.
let lastQuery = '';
let executed = false;
let paletteModeRepaint: (() => void) | null = null;

function switchPaletteMode(m: SearchMode): void {
  setMode(m);
  paletteModeRepaint?.();
  if (input) {
    input.value = lastQuery;
    render();
    input.focus();
    if (input.value) input.select();
  }
}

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
  // Unit-circle convention: the arc starts at (0,1) — 12 o'clock — and
  // fills counterclockwise. SVG dashes run clockwise from 3 o'clock, so
  // mirror across x (start → 9 o'clock, direction → CCW) then rotate +90°
  // (9 o'clock → 12 o'clock, direction preserved).
  return `<span class="kbar-conf" title="${pct}% of confidence across these results">
    <svg viewBox="0 0 26 26" aria-label="confidence share ${pct}%">
      <circle class="ring-bg" cx="13" cy="13" r="${r}"></circle>
      <circle class="ring-fg" cx="13" cy="13" r="${r}"
        stroke-dasharray="${((pct / 100) * C).toFixed(2)} ${C.toFixed(2)}"
        transform="rotate(90 13 13) translate(26 0) scale(-1 1)"></circle>
      <text class="ring-num" x="13" y="16" text-anchor="middle">${pct}</text>
    </svg>
  </span>`;
}

// Shares with the ≤1% noise floor applied: prune, then redistribute so
// the displayed numbers always sum to exactly 100.
function pruneShares(confs: number[]): { keep: boolean[]; pcts: number[] } {
  let pcts = shares(confs);
  const keep = pcts.map((p) => p > 1);
  if (keep.some((k) => !k)) {
    const kept = shares(confs.filter((_, i) => keep[i]));
    let j = 0;
    pcts = confs.map((_, i) => (keep[i] ? kept[j++] : 0));
  }
  return { keep, pcts };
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
        ${modeBarHTML()}
      </div>
      <div class="kbar-status" aria-live="polite"></div>
      <div class="kbar-banner" hidden></div>
      <ul class="kbar-results" role="listbox"></ul>
      <div class="kbar-hints"><span>↑↓ navigate</span><span>↵ open</span><span>tab commit</span><span>esc close</span></div>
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
  paletteModeRepaint = wireModeBar(overlay.querySelector('.kbar-modes') as HTMLElement, () => {
    render();
    input.focus();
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
    const typed = typedOf(input);
    const pending = pendingToken(typed);
    const best = pending ? bestCompletion(pending) : null;
    if (!best) return false;
    addChip(best.chip);
    const parts = typed.split(/\s+/);
    parts.pop();
    input.value = parts.join(' ') + (parts.length ? ' ' : '');
    renderChips();
    render();
    return true;
  };

  // Collapse a highlighted ghost completion (used by slash commands).
  const acceptGhost = (): boolean => {
    if (
      input.selectionEnd === input.value.length &&
      input.selectionStart !== null &&
      input.selectionStart < (input.selectionEnd ?? 0)
    ) {
      input.setSelectionRange(input.value.length, input.value.length);
      render();
      return true;
    }
    return false;
  };

  let deb: ReturnType<typeof setTimeout>;
  let deleting = false;
  input.addEventListener('input', () => {
    // Inline autocomplete (Zen-style): fill the rest of the best filter
    // completion and keep it selected, so typing replaces it and Tab
    // accepts it. Suppressed while deleting.
    // The ghost always ends with a trailing space, so the completed token
    // stays highlighted "until the last second" and accepting it reads as
    // a finished word.
    if (!deleting && input.selectionStart === input.value.length) {
      const pending = pendingToken(input.value);
      const cmdFull = bestCommand(input.value);
      if (pending && pending.length > 1) {
        const best = bestCompletion(pending);
        if (best && best.token.length >= pending.length && best.token.startsWith(pending)) {
          const base = input.value;
          input.value = base + best.token.slice(pending.length) + ' ';
          input.setSelectionRange(base.length, input.value.length);
        }
      } else if (cmdFull && input.value.length > 1) {
        const base = input.value;
        input.value = cmdFull + ' ';
        input.setSelectionRange(base.length, input.value.length);
      }
    }
    deleting = false;
    clearTimeout(deb);
    deb = setTimeout(render, 90);
  });
  const move = (dir: 1 | -1) => {
    const n = list.children.length;
    if (n) {
      active = (active + (dir === 1 ? 1 : n - 1)) % n;
      paintActive();
    }
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Backspace' || e.key === 'Delete') deleting = true;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      move(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'Enter' && current[active]) {
      activateRow(current[active], e.metaKey || e.ctrlKey);
    } else if (e.key === 'Tab') {
      // Command ghost: Tab accepts the completion text (Enter then runs).
      if (input.value.startsWith('/') && acceptGhost()) {
        e.preventDefault();
      } else if (commitPending()) {
        e.preventDefault();
      } else {
        const firstCommit = current.findIndex((r) => r.kind === 'commit');
        if (firstCommit !== -1) {
          e.preventDefault();
          activateRow(
            current[active]?.kind === 'commit' ? current[active] : current[firstCommit],
            false
          );
        }
      }
    } else if (e.key === ' ') {
      // Space is equivalent to Tab whenever a completion is highlighted,
      // and also commits a filter typed out verbatim ("@blog" + space).
      if (input.value.startsWith('/') && acceptGhost()) {
        e.preventDefault();
      } else {
        const pending = pendingToken(typedOf(input));
        const exact = pending && bestCompletion(pending)?.token === pending;
        if ((hasGhost(input) || exact) && commitPending()) e.preventDefault();
      }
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
    if (!row.keep) {
      executed = true;
      lastQuery = '';
      closePalette();
    }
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
    executed = true;
    lastQuery = '';
    closePalette();
    return;
  }
  try {
    sessionStorage.setItem('kbar-flash', row.u);
  } catch {}
  executed = true;
  lastQuery = '';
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

// Search should just work — the only state worth narrating is the one
// real wait, while better ranking is still downloading.
function statusText(): string {
  if (searchMode === 'smart' && modelState === 'loading')
    return `Improving results — ${Math.round(modelProgress * 100)}%`;
  return '';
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
  const raw = typedOf(input);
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
    } else if (searchMode === 'grep' && text) {
      // grep mode in the palette: literal/regex matches, ranked by count
      const re = buildGrepRegex(text);
      if (!re) {
        setBanner('Invalid pattern.');
      } else {
        setBanner(null);
        let pool = index.entries;
        if (scopes.length) pool = pool.filter((e) => scopes.includes(sectionOf(e)));
        if (tags.length) pool = pool.filter((e) => tags.every((t) => (e.g || []).includes(t)));
        const hits = pool
          .map((entry) => ({ entry, count: findMatches(entry.o, [re]).length }))
          .filter((h) => h.count > 0)
          .sort((a, b) => b.count - a.count)
          .slice(0, 5);
        if (hits.length === 0) {
          html.push(`<li class="kbar-empty">No matches for “${esc(text)}”.</li>`);
        }
        hits.forEach((h) => {
          rows.push({ kind: 'nav', u: h.entry.u });
          const ex = excerptsOf(h.entry.o, [re], 1);
          html.push(
            rowHTML(
              rows.length - 1,
              esc(h.entry.t),
              ex.length ? markMatches(ex[0], [re]) : esc(h.entry.s),
              `<span class="kbar-kind">${h.count}</span>`,
              h.entry.h ? `<span class="kbar-crumb"> › ${esc(h.entry.h)}</span>` : ''
            )
          );
        });
        if (hits.length) {
          rows.push({ kind: 'nav', u: seeAllUrl(text, scopes, tags) + '&mode=grep' });
          html.push(
            `<li class="kbar-item kbar-more" role="option" id="kbar-opt-${rows.length - 1}">
               See all matches for “${esc(text)}” <span class="kbar-more-arrow">→</span>
             </li>`
          );
        }
      }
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
      // Bare filters with no query: the primary action is the aggregate
      // destination itself — the section page for @scope, the tag page
      // for #tag — pre-highlighted so Enter goes straight there. The
      // filtered entries below are a preview.
      if (!text) {
        scopes.forEach((s) => {
          rows.push({ kind: 'nav', u: `/${s === 'home' ? '' : s}` });
          html.push(
            `<li class="kbar-item kbar-more kbar-goto" role="option" id="kbar-opt-${rows.length - 1}">
               Go to ${esc(s[0].toUpperCase() + s.slice(1))} <span class="kbar-more-arrow">→</span>
             </li>`
          );
        });
        tags.forEach((t) => {
          rows.push({ kind: 'nav', u: `/tags/${encodeURIComponent(t)}/` });
          html.push(
            `<li class="kbar-item kbar-more kbar-goto" role="option" id="kbar-opt-${rows.length - 1}">
               Go to everything tagged #${esc(t)} <span class="kbar-more-arrow">→</span>
             </li>`
          );
        });
      }

      // Drop noise: anything whose share of confidence is ≤1% isn't worth
      // a row; redistribute shares over what remains.
      let shown = noMatch ? [] : results;
      let pcts: number[] = [];
      if (semantic && shown.length) {
        const pruned = pruneShares(shown.map((r) => r.conf as number));
        shown = shown.filter((_, i) => pruned.keep[i]);
        pcts = pruned.pcts.filter((p) => p > 0);
      }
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
  executed = false;
  overlay!.classList.add('open');
  document.body.style.overflow = 'hidden';
  input.value = lastQuery;
  chips = [];
  renderChips();
  render();
  input.focus();
  if (input.value) input.select();
  loadIndex();
  loadModel();
}

function closePalette(): void {
  if (!overlay) return;
  if (!executed) lastQuery = typedOf(input);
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
    // On the search page, "/" focuses the page's own search bar.
    const sp = document.getElementById('sp-input') as HTMLInputElement | null;
    if (sp) sp.focus();
    else openPalette();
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
  const spChips = document.getElementById('sp-chips')!;
  const spView = document.getElementById('sp-view')!;
  const spFacets = document.getElementById('sp-facets')!;
  const spModes = document.getElementById('sp-modes')!;
  const params = new URLSearchParams(location.search);
  let pageChips: Chip[] = [
    ...(params.get('in') || '').split(',').filter(Boolean).map(
      (s): Chip => ({ kind: 'scope', value: s })
    ),
    ...(params.get('tags') || '').split(',').filter(Boolean).map(
      (t): Chip => ({ kind: 'tag', value: t })
    ),
  ];
  let grouped = true;
  const urlMode = params.get('mode');
  if (urlMode === 'grep') setMode('grep');
  else if (urlMode === 'smart' || urlMode === 'keyword') setMode('smart');
  spInput.value = params.get('q') || '';

  const pageCompletion = (pending: string): { token: string; chip: Chip } | null => {
    const best = bestCompletion(pending);
    return best && best.chip.kind !== 'external' ? best : null;
  };

  const paintChips = () => {
    spChips.innerHTML = pageChips
      .map(
        (c, i) =>
          `<span class="kbar-chip">${esc(chipLabel(c))}<button type="button" data-chip="${i}" aria-label="Remove">×</button></span>`
      )
      .join('');
  };

  const syncUrl = (text: string) => {
    const p = new URLSearchParams();
    if (text) p.set('q', text);
    const sc = pageChips.filter((c) => c.kind === 'scope').map((c) => c.value);
    const tg = pageChips.filter((c) => c.kind === 'tag').map((c) => c.value);
    if (sc.length) p.set('in', sc.join(','));
    if (tg.length) p.set('tags', tg.join(','));
    if (searchMode !== 'smart') p.set('mode', searchMode);
    history.replaceState(null, '', `/search/${p.toString() ? '?' + p.toString() : ''}`);
  };

  // grep.app-style facet rail: sections and tags with article counts,
  // computed from the current result set; click to toggle the filter.
  const paintFacets = (results: { entry: Entry }[]) => {
    const docsBySection = new Map<string, Set<string>>();
    const docsByTag = new Map<string, Set<string>>();
    results.forEach(({ entry }) => {
      const doc = entry.u.split('#')[0];
      const sec = sectionOf(entry);
      if (!docsBySection.has(sec)) docsBySection.set(sec, new Set());
      docsBySection.get(sec)!.add(doc);
      (entry.g || []).forEach((t) => {
        if (!docsByTag.has(t)) docsByTag.set(t, new Set());
        docsByTag.get(t)!.add(doc);
      });
    });
    const has = (kind: string, value: string) =>
      pageChips.some((c) => c.kind === kind && c.value === value);
    const row = (kind: 'scope' | 'tag', value: string, n: number) =>
      `<button type="button" class="sp-facet${has(kind, value) ? ' active' : ''}"
        data-kind="${kind}" data-value="${esc(value)}">
        <span>${kind === 'tag' ? '#' : ''}${esc(value)}</span><em>${n}</em></button>`;
    const secRows = [...docsBySection.entries()]
      .sort((a, b) => b[1].size - a[1].size)
      .map(([s, d]) => row('scope', s, d.size))
      .join('');
    const tagRows = [...docsByTag.entries()]
      .sort((a, b) => b[1].size - a[1].size)
      .map(([t, d]) => row('tag', t, d.size))
      .join('');
    spFacets.innerHTML =
      (secRows ? `<p>Section</p>${secRows}` : '') + (tagRows ? `<p>Tags</p>${tagRows}` : '');
  };

  const filteredPool = (): Entry[] => {
    if (!index) return [];
    const scopes = pageChips.filter((c) => c.kind === 'scope').map((c) => c.value);
    const tags = pageChips.filter((c) => c.kind === 'tag').map((c) => c.value);
    let pool = index.entries;
    if (scopes.length) pool = pool.filter((e) => scopes.includes(sectionOf(e)));
    if (tags.length) pool = pool.filter((e) => tags.every((t) => (e.g || []).includes(t)));
    return pool;
  };

  const excerptHTML = (o: string, regexes: RegExp[], max: number) => {
    const ex = excerptsOf(o, regexes, max);
    if (!ex.length) return `<span class="sp-line">${esc(o.slice(0, 160))}…</span>`;
    return ex.map((f) => `<span class="sp-line">${markMatches(f, regexes)}</span>`).join('');
  };

  const paint = () => {
    if (!index) {
      spStatus.textContent = 'Loading…';
      return;
    }
    const typed = typedOf(spInput);
    const text = typed.trim().replace(/[@#]\S*\s*$/, '').replace(/[@#]/g, ' ').trim();
    const scopes = pageChips.filter((c) => c.kind === 'scope').map((c) => c.value);
    const tags = pageChips.filter((c) => c.kind === 'tag').map((c) => c.value);
    syncUrl(text);
    const improving =
      searchMode === 'smart' && modelState === 'loading'
        ? ` · improving — ${Math.round(modelProgress * 100)}%`
        : '';

    // ── grep mode: literal/regex matching over the original text ──
    if (searchMode === 'grep') {
      spView.hidden = true;
      if (!text) {
        spStatus.textContent = 'Type a pattern to grep the whole site.';
        spResults.innerHTML = '';
        paintFacets(filteredPool().map((entry) => ({ entry })));
        return;
      }
      const re = buildGrepRegex(text);
      if (!re) {
        spStatus.textContent = 'Invalid pattern.';
        spResults.innerHTML = '';
        return;
      }
      const hits = filteredPool()
        .map((entry) => ({ entry, count: findMatches(entry.o, [re]).length }))
        .filter((h) => h.count > 0)
        .sort((a, b) => b.count - a.count)
        .slice(0, 100);
      const total = hits.reduce((a, h) => a + h.count, 0);
      spStatus.textContent = `${total} match${total === 1 ? '' : 'es'} in ${hits.length} section${
        hits.length === 1 ? '' : 's'
      }`;
      paintFacets(hits);
      spResults.innerHTML = hits
        .map(
          (h) => `
          <li class="sp-item sp-grep">
            <a href="${esc(h.entry.u)}">
              <span class="kbar-title">${esc(h.entry.t)}${
                h.entry.h ? `<span class="kbar-crumb"> › ${esc(h.entry.h)}</span>` : ''
              }</span>
              ${excerptHTML(h.entry.o, [re], 4)}
            </a>
            <span class="sp-count">${h.count}</span>
          </li>`
        )
        .join('');
      return;
    }

    // ── smart / keyword modes ──
    let results = runSearch(text, scopes, tags, 50);
    results = results.filter((r) => r.conf === null || r.conf > 0.01);
    const qTerms = terms(text);
    const regexes = termRegexes(qTerms);
    spView.hidden = results.length === 0;
    paintFacets(results);

    const itemHTML = (r: Result, pct: number | null) => `
      <li class="sp-item">
        <a href="${esc(r.entry.u)}">
          <span class="kbar-title">${esc(r.entry.t)}${
            r.entry.h ? `<span class="kbar-crumb"> › ${esc(r.entry.h)}</span>` : ''
          }</span>
          ${text ? excerptHTML(r.entry.o, regexes, 2) : `<span class="sp-line">${esc(r.entry.s)}…</span>`}
        </a>
        ${pct !== null ? ring(pct) : ''}
      </li>`;

    if (!grouped) {
      let shown = results;
      let pcts: number[] = [];
      const sem = shown.length > 0 && shown[0].conf !== null;
      if (sem) {
        const pruned = pruneShares(shown.map((r) => r.conf as number));
        shown = shown.filter((_, i) => pruned.keep[i]);
        pcts = pruned.pcts.filter((p) => p > 0);
      }
      spStatus.textContent = `${shown.length} result${shown.length === 1 ? '' : 's'}` + improving;
      spResults.innerHTML = shown.map((r, i) => itemHTML(r, sem ? pcts[i] : null)).join('');
      return;
    }
    const groups = new Map<string, { title: string; best: Result; n: number; score: number }>();
    results.forEach((r) => {
      const doc = r.entry.u.split('#')[0];
      const g = groups.get(doc);
      if (!g) groups.set(doc, { title: r.entry.t, best: r, n: 1, score: r.score });
      else {
        g.n++;
        if (r.score > g.score) {
          g.score = r.score;
          g.best = r;
        }
      }
    });
    let arr = [...groups.entries()].sort((a, b) => b[1].score - a[1].score);
    let pcts: number[] = [];
    const sem = arr.length > 0 && arr[0][1].best.conf !== null;
    if (sem) {
      const pruned = pruneShares(arr.map(([, g]) => g.best.conf as number));
      arr = arr.filter((_, i) => pruned.keep[i]);
      pcts = pruned.pcts.filter((p) => p > 0);
    }
    const matches = arr.reduce((a, [, g]) => a + g.n, 0);
    spStatus.textContent =
      `${arr.length} article${arr.length === 1 ? '' : 's'}` +
      (matches > arr.length ? ` · ${matches} matches` : '') +
      improving;
    spResults.innerHTML = arr
      .map(
        ([doc, g], i) => `
        <li class="sp-item">
          <a href="${esc(text ? g.best.entry.u : doc)}">
            <span class="kbar-title">${esc(g.title)}</span>
            ${
              text
                ? excerptHTML(g.best.entry.o, regexes, 2)
                : `<span class="sp-line">${esc(g.best.entry.s)}…</span>`
            }
          </a>
          ${g.n > 1 && text ? `<span class="sp-count">${g.n} matches</span>` : ''}
          ${sem ? ring(pcts[i]) : ''}
        </li>`
      )
      .join('');
  };

  spChips.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('[data-chip]') as HTMLElement | null;
    if (btn) {
      pageChips.splice(Number(btn.dataset.chip), 1);
      paintChips();
      paint();
      spInput.focus();
    }
  });
  spFacets.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('.sp-facet') as HTMLElement | null;
    if (!btn) return;
    const kind = btn.dataset.kind as 'scope' | 'tag';
    const value = btn.dataset.value!;
    const at = pageChips.findIndex((c) => c.kind === kind && c.value === value);
    if (at !== -1) pageChips.splice(at, 1);
    else pageChips.push({ kind, value });
    paintChips();
    paint();
  });
  spView.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('[data-view]') as HTMLElement | null;
    if (!btn) return;
    grouped = btn.dataset.view === 'grouped';
    spView.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
    paint();
  });
  spModes.innerHTML = modeBarHTML();
  wireModeBar(spModes, paint);

  const commitPagePending = (): boolean => {
    const typed = typedOf(spInput);
    const pending = pendingToken(typed);
    const best = pending ? pageCompletion(pending) : null;
    if (!best) return false;
    if (!pageChips.some((c) => c.kind === best.chip.kind && c.value === best.chip.value))
      pageChips.push(best.chip);
    const parts = typed.split(/\s+/);
    parts.pop();
    spInput.value = parts.join(' ') + (parts.length ? ' ' : '');
    paintChips();
    paint();
    return true;
  };

  let deb: ReturnType<typeof setTimeout>;
  let deleting = false;
  spInput.addEventListener('input', () => {
    // no ghost autocomplete in grep mode — patterns are literal text
    if (searchMode !== 'grep' && !deleting && spInput.selectionStart === spInput.value.length) {
      const pending = pendingToken(spInput.value);
      if (pending && pending.length > 1) {
        const best = pageCompletion(pending);
        if (best && best.token.length >= pending.length && best.token.startsWith(pending)) {
          const base = spInput.value;
          spInput.value = base + best.token.slice(pending.length) + ' ';
          spInput.setSelectionRange(base.length, spInput.value.length);
        }
      }
    }
    deleting = false;
    clearTimeout(deb);
    deb = setTimeout(paint, 120);
  });
  spInput.addEventListener('keydown', (e) => {
    if (e.key === 'Backspace' || e.key === 'Delete') deleting = true;
    if (searchMode === 'grep') return;
    if (e.key === 'Tab') {
      if (commitPagePending()) e.preventDefault();
    } else if (e.key === ' ') {
      const pending = pendingToken(typedOf(spInput));
      const exact = pending && pageCompletion(pending)?.token === pending;
      if ((hasGhost(spInput) || exact) && commitPagePending()) e.preventDefault();
    } else if (
      e.key === 'Backspace' &&
      spInput.selectionStart === 0 &&
      spInput.selectionEnd === 0 &&
      pageChips.length
    ) {
      e.preventDefault();
      pageChips.pop();
      paintChips();
      paint();
    }
  });

  paintChips();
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
