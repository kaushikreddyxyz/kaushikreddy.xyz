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
import { copyText } from './copy-core';
import { MCP_URL, FEEDBACK_FORM_URL, CAL_USERNAME } from '../lib/site-actions.mjs';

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

// In-bar mode icons, both pre-existing SVGs used verbatim: semantic is
// svgrepo.com/svg/371155/cluster (a vector/embedding graph), standard is
// the VS Code codicon search.svg. Neither resembles the ".*" regex option
// shown inside grep mode, so mode toggles can't be confused with options.
const ICON_SEMANTIC =
  '<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M14 12c-0.372 0.011-0.716 0.121-1.008 0.305l-2.212-2.155c0.434-0.547 0.708-1.239 0.74-1.993l1.57-0.157c0.225 0.556 0.76 0.941 1.385 0.941 0.823 0 1.49-0.667 1.49-1.49s-0.667-1.49-1.49-1.49c-0.749 0-1.368 0.552-1.474 1.271l-1.591 0.128c-0.224-1.136-0.973-2.060-1.978-2.521l0.308-0.839h0.26c1.099-0.008 1.986-0.9 1.986-2 0-1.105-0.895-2-2-2s-2 0.895-2 2c0 0.742 0.404 1.39 1.004 1.735l-0.27 0.855c-0.227-0.054-0.487-0.084-0.754-0.084-0.83 0-1.59 0.296-2.181 0.789l-2.994-3.004c0.141-0.224 0.225-0.497 0.225-0.79 0-0.828-0.672-1.5-1.5-1.5s-1.5 0.672-1.5 1.5c0 0.823 0.663 1.492 1.484 1.5 0.281-0.001 0.544-0.079 0.767-0.214l2.993 3.004c-0.474 0.588-0.76 1.344-0.76 2.168 0 0.015 0 0.030 0 0.045-0 0.058-0 0.108-0 0.158l-0.66 0.11c-0.313-0.72-1.019-1.214-1.839-1.214-1.105 0-2 0.895-2 2s0.895 2 2 2c1.105 0 2-0.895 2-2 0-0.020-0-0.039-0.001-0.059l0.63-0.097c0.242 0.843 0.768 1.538 1.466 1.992l-0.556 1.188c-0.161-0.049-0.347-0.078-0.539-0.080-0.006-0-0.012-0-0.017-0-1.105 0-2 0.895-2 2s0.895 2 2 2c1.105 0 2-0.895 2-2 0-0.64-0.301-1.211-0.769-1.577l0.566-1.153c0.364 0.146 0.787 0.231 1.229 0.231 0.847 0 1.621-0.311 2.216-0.824l2.176 2.124c-0.25 0.33-0.4 0.748-0.4 1.2 0 1.105 0.895 2 2 2s2-0.895 2-2c0-1.105-0.895-2-2-2 0 0 0 0 0 0zM5 15c-0.552 0-1-0.448-1-1s0.448-1 1-1c0.552 0 1 0.448 1 1s-0.448 1-1 1zM8 10.5c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5c1.381 0 2.5 1.119 2.5 2.5s-1.119 2.5-2.5 2.5z"/></svg>';
const ICON_GREP =
  '<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M10.0195 10.7266C9.06578 11.5217 7.83875 12 6.5 12C3.46243 12 1 9.53757 1 6.5C1 3.46243 3.46243 1 6.5 1C9.53757 1 12 3.46243 12 6.5C12 7.83875 11.5217 9.06578 10.7266 10.0195L13.8535 13.1464C14.0488 13.3417 14.0488 13.6583 13.8535 13.8536C13.6583 14.0488 13.3417 14.0488 13.1464 13.8536L10.0195 10.7266ZM11 6.5C11 4.01472 8.98528 2 6.5 2C4.01472 2 2 4.01472 2 6.5C2 8.98528 4.01472 11 6.5 11C8.98528 11 11 8.98528 11 6.5Z"/></svg>';

// Palette icons, embedded verbatim from their sources: row icons are VS
// Code codicons (book, note, beaker, pulse, link-external); keycap glyphs
// are Lucide (corner-down-left, arrow-up, arrow-down, arrow-right-to-line)
// — stroke icons read better at keycap size than filled ones.
const I_BOOK =
  '<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M2.5 2C1.67157 2 1 2.67157 1 3.5V12.5C1 13.3284 1.67157 14 2.5 14H6C6.8178 14 7.54389 13.6073 8 13.0002C8.45612 13.6073 9.1822 14 10 14H13.5C14.3284 14 15 13.3284 15 12.5V3.5C15 2.67157 14.3284 2 13.5 2H10C9.1822 2 8.45612 2.39267 8 2.99976C7.54389 2.39267 6.8178 2 6 2H2.5ZM7.5 4.5V11.5C7.5 12.3284 6.82843 13 6 13H2.5C2.22386 13 2 12.7761 2 12.5V3.5C2 3.22386 2.22386 3 2.5 3H6C6.82843 3 7.5 3.67157 7.5 4.5ZM8.5 11.5V4.5C8.5 3.67157 9.17157 3 10 3H13.5C13.7761 3 14 3.22386 14 3.5V12.5C14 12.7761 13.7761 13 13.5 13H10C9.17157 13 8.5 12.3284 8.5 11.5Z"/></svg>';
const I_NOTE =
  '<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M4.5 2C3.11929 2 2 3.11929 2 4.5V11.5C2 12.8807 3.11929 14 4.5 14H8.17157C8.83461 14 9.4705 13.7366 9.93934 13.2678L13.2678 9.93934C13.7366 9.4705 14 8.83461 14 8.17157V4.5C14 3.11929 12.8807 2 11.5 2H4.5ZM3 4.5C3 3.67157 3.67157 3 4.5 3H11.5C12.3284 3 13 3.67157 13 4.5V8H10.5C9.11929 8 8 9.11929 8 10.5V13H4.5C3.67157 13 3 12.3284 3 11.5V4.5ZM9 12.7505V10.5C9 9.67157 9.67157 9 10.5 9H12.7505C12.6955 9.08295 12.6321 9.16082 12.5607 9.23223L9.23223 12.5607C9.16082 12.6321 9.08295 12.6955 9 12.7505Z"/></svg>';
const I_BEAKER =
  '<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M12 0.998993C12.276 0.998993 12.5 1.22299 12.5 1.49899C12.5 1.77499 12.276 1.99899 12 1.99899H11.004V6.68299C11.004 7.26299 11.148 7.83299 11.423 8.34299L13.819 12.789C14.358 13.788 13.634 15.001 12.499 15.001H3.50101C2.36501 15.001 1.64301 13.788 2.18101 12.789L4.57501 8.34499C4.85001 7.83499 4.99401 7.26399 4.99401 6.68499V1.99899H4.00001C3.72401 1.99899 3.50001 1.77499 3.50001 1.49899C3.50001 1.22299 3.72401 0.998993 4.00001 0.998993H12ZM5.99401 1.99899V6.68599C5.99401 7.43099 5.80901 8.16399 5.45601 8.81999L4.82101 9.99899H11.18L10.543 8.81699C10.19 8.16099 10.005 7.42799 10.005 6.68199V1.99899H5.99401ZM11.718 10.999H4.28201L3.06201 13.263C2.88201 13.597 3.12401 14 3.50201 14H12.499C12.877 14 13.119 13.596 12.939 13.263L11.718 10.999Z"/></svg>';
const I_PULSE =
  '<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M5.76002 2.49999C5.98102 2.50399 6.17302 2.65399 6.23202 2.86699L8.52102 11.19L10.271 5.35599C10.332 5.15399 10.513 5.01099 10.724 4.99999C10.935 4.98899 11.13 5.11199 11.211 5.30699L12.333 7.99899H14C14.276 7.99899 14.5 8.22299 14.5 8.49899C14.5 8.77499 14.276 8.99899 14 8.99899H12C11.798 8.99899 11.616 8.87799 11.538 8.69099L10.826 6.98299L8.97802 13.142C8.91402 13.356 8.71602 13.501 8.49302 13.498C8.27002 13.495 8.07602 13.346 8.01702 13.131L5.71402 4.75699L4.47502 8.64999C4.40902 8.85799 4.21602 8.99799 3.99902 8.99799H1.99902C1.72302 8.99799 1.49902 8.77399 1.49902 8.49799C1.49902 8.22199 1.72302 7.99799 1.99902 7.99799H3.63302L5.27202 2.84599C5.33902 2.63499 5.53702 2.49299 5.75802 2.49799L5.76002 2.49999Z"/></svg>';
const I_EXTERNAL =
  '<svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M15 9.5V12.5C15 13.879 13.879 15 12.5 15H3.5C2.121 15 1 13.879 1 12.5V3.5C1 2.121 2.121 1 3.5 1H6.5C6.776 1 7 1.224 7 1.5C7 1.776 6.776 2 6.5 2H3.5C2.673 2 2 2.673 2 3.5V12.5C2 13.327 2.673 14 3.5 14H12.5C13.327 14 14 13.327 14 12.5V9.5C14 9.224 14.224 9 14.5 9C14.776 9 15 9.224 15 9.5ZM14.5 1H9.5C9.224 1 9 1.224 9 1.5C9 1.776 9.224 2 9.5 2H13.293L9.147 6.146C8.952 6.341 8.952 6.658 9.147 6.853C9.245 6.951 9.373 6.999 9.501 6.999C9.629 6.999 9.757 6.95 9.855 6.853L14.001 2.707V6.5C14.001 6.776 14.225 7 14.501 7C14.777 7 15.001 6.776 15.001 6.5V1.5C15.001 1.224 14.777 1 14.501 1H14.5Z"/></svg>';
const K_RETURN =
  '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 4v7a4 4 0 0 1-4 4H4"/><path d="m9 10-5 5 5 5"/></svg>';
const K_UP =
  '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 7-7 7 7"/><path d="M12 19V5"/></svg>';
const K_DOWN =
  '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14"/><path d="m19 12-7 7-7-7"/></svg>';
const K_TAB =
  '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 12H3"/><path d="m11 18 6-6-6-6"/><path d="M21 5v14"/></svg>';

// A keycap: fixed rounded square, flex-centered so glyphs LOOK centered.
function key(glyph: string): string {
  return `<kbd class="kbar-key">${glyph}</kbd>`;
}

function modeBarHTML(): string {
  return `<span class="kbar-modes" role="group" aria-label="Search mode">
    <button type="button" data-gopt="case" class="kbar-mode" title="Match case" aria-label="Match case">Aa</button>
    <button type="button" data-gopt="word" class="kbar-mode" title="Whole words" aria-label="Whole words"><u>ab</u></button>
    <button type="button" data-gopt="regex" class="kbar-mode" title="Regular expression" aria-label="Regular expression">.*</button>
    <span class="kbar-mode-sep"></span>
    <button type="button" data-mode="smart" class="kbar-mode" title="Use semantic search (/semantic)" aria-label="Semantic search">${ICON_SEMANTIC}</button>
    <button type="button" data-mode="grep" class="kbar-mode" title="Use standard search (/standard)" aria-label="Standard search">${ICON_GREP}</button>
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
// External destinations. `search` is present ONLY where the platform can
// scope a query to MY content — those URLs pin the author/user filter.
// Platforms without a usable scoped search (LinkedIn, Scholar, Cal) are
// profile-only: any typed query still lands on the profile.
const EXTERNAL: Record<
  string,
  { name: string; profile: string; search?: (q: string) => string }
> = {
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
    // LW's search has no author URL param; including the handle in the
    // query text biases the author-indexed field to my posts.
    search: (q) =>
      `https://www.lesswrong.com/search?query=${encodeURIComponent(`${q} kaushikreddyxyz`)}`,
  },
  hf: {
    name: 'Hugging Face',
    profile: 'https://huggingface.co/kaushikreddyxyz',
    search: (q) =>
      `https://huggingface.co/models?author=kaushikreddyxyz&search=${encodeURIComponent(q)}`,
  },
  cal: {
    name: 'Cal',
    profile: 'https://cal.com/kaushikreddyxyz',
  },
  scholar: {
    name: 'Google Scholar',
    profile: 'https://scholar.google.com/citations?user=GNC3dEkAAAAJ&hl=en',
  },
  in: {
    name: 'LinkedIn',
    profile: 'https://linkedin.com/in/kaushikreddyxyz',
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
  { t: 'Blog', u: '/blog', s: 'Essays', icon: I_BOOK },
  { t: 'Notes', u: '/notes', s: 'Short, informal notes', icon: I_NOTE },
  { t: 'Research', u: '/research', s: 'Papers and write-ups', icon: I_BEAKER },
  { t: 'Now', u: '/now', s: 'What I’m focused on', icon: I_PULSE },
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
  copyText(bib, 'BibTeX');
}

// Slash commands are ACTIONS only; anything that merely moves you
// somewhere lives in the @ command space (which doubles as focused
// search). Available when the input starts with "/".
// /book: native Cal.com booking. The embed SDK is loaded lazily on
// first use and opens their booking flow as an in-page modal (branded
// with the site accent). If the embed fails to come up, fall back to
// opening cal.com in a new tab so booking always works.
const CAL_LINK = CAL_USERNAME;
let calBooted = false;

function bootCal(): void {
  if (calBooted) return;
  calBooted = true;
  // Official embed loader (queue shim; embed.js drains the queue).
  /* eslint-disable */
  (function (C: any, A: string, L: string) {
    let p = function (a: any, ar: any) { a.q.push(ar); };
    let d = C.document;
    C.Cal = C.Cal || function () {
      let cal = C.Cal; let ar = arguments;
      if (!cal.loaded) {
        cal.ns = {}; cal.q = cal.q || [];
        d.head.appendChild(d.createElement('script')).src = A;
        cal.loaded = true;
      }
      if (ar[0] === L) {
        const api: any = function () { p(api, arguments); };
        const namespace = ar[1]; api.q = api.q || [];
        if (typeof namespace === 'string') {
          cal.ns[namespace] = cal.ns[namespace] || api;
          p(cal.ns[namespace], ar); p(cal, ['initNamespace', namespace]);
        } else p(cal, ar);
        return;
      }
      p(cal, ar);
    };
  })(window, 'https://app.cal.com/embed/embed.js', 'init');
  /* eslint-enable */
  const w = window as any;
  w.Cal('init', { origin: 'https://cal.com' });
  w.Cal('ui', {
    theme: 'light',
    cssVarsPerTheme: { light: { 'cal-brand': '#2a7a57' } },
    hideEventTypeDetails: false,
  });
}

function openCalBooking(): void {
  bootCal();
  (window as any).Cal('modal', { calLink: CAL_LINK });
  // Fallback: if the embed modal hasn't materialized shortly, use a tab.
  setTimeout(() => {
    if (!document.querySelector('cal-modal-box')) {
      window.open(`https://cal.com/${CAL_LINK}`, '_blank', 'noopener');
    }
  }, 3500);
}

const COMMANDS: { c: string; d: string; make: () => Row }[] = [
  {
    c: '/chat',
    d: 'Book a time to chat with me.',
    make: () => ({ kind: 'run', run: openCalBooking }),
  },
  {
    c: '/mcp',
    d: 'Copy the MCP server URL — AI agents can use this site natively',
    make: () => ({
      kind: 'run',
      run: () => copyText(MCP_URL, 'MCP endpoint'),
    }),
  },
  {
    c: '/feedback',
    d: 'Send me anonymous feedback (new tab)',
    make: () => ({
      kind: 'run',
      run: () => window.open(FEEDBACK_FORM_URL, '_blank', 'noopener'),
    }),
  },
  { c: '/cite', d: 'Copy BibTeX for this page', make: () => ({ kind: 'run', run: copyBibtex }) },
  {
    c: '/email',
    d: 'Copy my email address',
    make: () => ({
      kind: 'run',
      run: () => copyText('kaushikreddyxyz@gmail.com', 'email'),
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
          if (/^(\/blog|\/notes|\/research)\//.test(u) && e.d) {
            if (!docs.has(u) || e.d > docs.get(u)!) docs.set(u, e.d);
          }
        });
        const best = [...docs.entries()].sort((a, b) => (a[1] < b[1] ? 1 : -1))[0];
        if (best) location.assign(best[0]);
      },
    }),
  },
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
              .filter((u) => /^(\/blog|\/notes|\/research)\//.test(u))
          ),
        ];
        if (docs.length) location.assign(docs[Math.floor(Math.random() * docs.length)]);
      },
    }),
  },
  {
    c: '/url',
    d: 'Copy URL for this page',
    make: () => ({
      kind: 'run',
      run: () => copyText(location.href.replace(/[?#].*$/, ''), 'link'),
    }),
  },
  {
    c: '/md',
    d: 'Open this page as Markdown (new tab)',
    make: () => ({
      kind: 'run',
      run: () => {
        const m = location.pathname.match(/^(\/blog|\/notes|\/research)\/([^/]+)\/?$/);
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
    c: '/fonts',
    d: 'Open the font lab',
    make: () => ({
      kind: 'run',
      run: () => (window as any).__fontlabToggle?.(),
    }),
  },
  {
    c: '/standard',
    d: 'Use standard search',
    make: () => ({ kind: 'run', keep: true, run: () => switchPaletteMode('grep') }),
  },
  {
    c: '/semantic',
    d: 'Use semantic search',
    make: () => ({ kind: 'run', keep: true, run: () => switchPaletteMode('smart') }),
  },
  {
    c: '/vector',
    d: 'Use semantic search (alias)',
    make: () => ({ kind: 'run', keep: true, run: () => switchPaletteMode('smart') }),
  },
  {
    c: '/sudo',
    d: 'Execute with elevated privileges',
    make: () => ({
      kind: 'run',
      keep: true,
      run: () =>
        setBanner('Nice try. This incident will be reported.'),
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
               placeholder="Search — try #tag, @location, /macros to filter options" aria-label="Search" />
        ${modeBarHTML()}
      </div>
      <div class="kbar-status" aria-live="polite"></div>
      <div class="kbar-banner" hidden></div>
      <ul class="kbar-results" role="listbox"></ul>
      <div class="kbar-hints">
        <span>Select ${key(K_UP)}${key(K_DOWN)}</span>
        <span>Open ${key(K_RETURN)}</span>
        <span>Filter ${key(K_TAB)}</span>
        <span>Close ${key('esc')}</span>
      </div>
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
      chips = [];
      closePalette();
    }
    return;
  }
  if (row.kind === 'commit') {
    addChip(row.chip);
    // Remove the pending token from the input. Work from typedOf (not the
    // raw value): a highlighted ghost adds a trailing space, and splitting
    // that yields an empty last element — pop() would remove it instead of
    // the token, leaving "@notes" duplicated next to its own chip.
    const parts = typedOf(input).split(/\s+/).filter(Boolean);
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
    chips = [];
    closePalette();
    return;
  }
  try {
    sessionStorage.setItem('kbar-flash', row.u);
  } catch {}
  executed = true;
  lastQuery = '';
  chips = [];
  if (newTab) window.open(row.u, '_blank');
  else {
    const [path] = row.u.split('#');
    location.assign(row.u);
    if (path === location.pathname) flashTarget(row.u);
  }
  closePalette();
}

// Rows are matched by their kbar-opt-N id, not child position: the list
// also holds non-row <li>s (section labels, empty states) that must never
// shift the row↔index correspondence.
function paintActive(): void {
  list.querySelectorAll<HTMLElement>('li[id^="kbar-opt-"]').forEach((li) => {
    const i = Number(li.id.slice('kbar-opt-'.length));
    li.classList.toggle('active', i === active);
    li.setAttribute('aria-selected', i === active ? 'true' : 'false');
  });
  (list.querySelector(`#kbar-opt-${active}`) as HTMLElement | null)?.scrollIntoView({
    block: 'nearest',
  });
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

function rowHTML(
  i: number,
  title: string,
  snippet: string,
  right: string,
  crumb = '',
  icon = ''
): string {
  return `
    <li class="kbar-item" role="option" id="kbar-opt-${i}">
      ${icon ? `<span class="kbar-ico">${icon}</span>` : ''}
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
          `<span class="kbar-go">${key(K_RETURN)}</span>`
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
          d: v.search ? `Search my ${v.name}` : `Open my ${v.name}`,
        })),
      ].filter((x) => x.chip.value.startsWith(part));
      cands.slice(0, 7).forEach((x) => {
        rows.push({ kind: 'commit', chip: x.chip });
        html.push(
          rowHTML(
            rows.length - 1,
            `<span class="kbar-cmd">${esc(chipLabel(x.chip))}</span>`,
            esc(x.d),
            key(K_TAB)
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
              key(K_TAB)
            )
          );
        });
    }
  }

  // external chip: action row using the free text
  if (externalChip) {
    const ext = EXTERNAL[externalChip.value];
    const url = text && ext.search ? ext.search(text) : ext.profile;
    rows.push({ kind: 'external', url });
    html.push(
      rowHTML(
        rows.length - 1,
        text && ext.search
          ? `Search my ${esc(ext.name)} for “${esc(text)}”`
          : `Open my ${esc(ext.name)}`,
        esc(url),
        `<span class="kbar-ext">${I_EXTERNAL}</span>`
      )
    );
  }

  let weak = false;
  if (!raw.trim() && chips.length === 0) {
    html.push('<li class="kbar-label">Quick links</li>');
    QUICK.forEach((r) => {
      rows.push({ kind: 'nav', u: r.u });
      html.push(
        rowHTML(
          rows.length - 1,
          esc(r.t),
          esc(r.s),
          `<span class="kbar-go">${key(K_RETURN)}</span>`,
          '',
          r.icon
        )
      );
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
  list.querySelectorAll<HTMLElement>('li[id^="kbar-opt-"]').forEach((li) => {
    const i = Number(li.id.slice('kbar-opt-'.length));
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
  // An unfinished session is restored whole: chips persist alongside
  // lastQuery and are only cleared when something actually executes.
  input.value = lastQuery;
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

// Page elements can open the palette PRE-TYPED (advertises the palette
// while routing to a command): <a data-palette="/feedback">…</a>.
// The href stays as a no-JS fallback.
document.addEventListener('click', (e) => {
  const t = (e.target as HTMLElement).closest('[data-palette]');
  if (!t) return;
  e.preventDefault();
  openPalette();
  input.value = t.getAttribute('data-palette') || '';
  render();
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
  if (urlMode === 'grep' || urlMode === 'standard') setMode('grep');
  else if (urlMode === 'smart' || urlMode === 'keyword' || urlMode === 'semantic' || urlMode === 'vector')
    setMode('smart');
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
    if (searchMode !== 'smart') p.set('mode', 'standard');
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
