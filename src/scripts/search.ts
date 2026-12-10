// Cmd/Ctrl+K (or "/") search palette.
//
// Ranking is an upgrade-in-place ladder, best-effort at every rung:
//   1. lexical — BM25-with-IDF (light stemming, phrase/title boosts)
//      renders instantly the moment the small index arrives;
//   2. cloud — /api/rerank (a bge-reranker-base cross-encoder on
//      Workers AI) rescores the lexical top candidates ~200ms later and
//      reorders the list in place;
//   3. local — when the cloud stage is unavailable or lexical retrieval
//      returns no candidates, the ~7.7MB int8 Model2Vec model gives us
//      on-device semantic retrieval.
//
// Semantic results sort by calibrated similarity. Indicators show each
// scored result's share of the relevance among the visible matches.
//
// Filters are committed chips (Zen-browser style): typing "@" or "#"
// offers completions, and only a SELECTED completion becomes a chip
// that stratifies the search — otherwise @/# text is treated as plain
// text. Backspace at the start of the input removes the last chip.
import { embed, parseModelBin } from '../lib/m2v.js';
import { formatPageCount } from '../lib/format';
import { copyText } from './copy-core';
import { toast } from './toast';
import { toggleFontLab } from './fontlab';
import { isLocalPreview } from './local-preview';
import { ARROW_UP as K_UP, ARROW_DOWN as K_DOWN, findSortOrder, sortRows, wireSortControls } from './sort-controls';
import { MCP_URL, FEEDBACK_FORM_URL, CAL_COMMAND, CAL_USERNAME, CONTACT_EMAIL } from '../lib/site-actions.mjs';

interface Entry {
  t: string;
  h: string | null;
  u: string;
  o: string; // original-case chunk text (excerpts render from this)
  p?: string; // continuation beyond the semantic index's text limit
  g?: string[];
  d?: string | null;
  w?: number; // word count of the full page
  l?: number; // word count of the passage before indexing truncates its text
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
let indexFacets: ReturnType<typeof collectFacetPages> | null = null;
let model: Model | null = null;
let modelProgress = 0;
let modelState: 'idle' | 'loading' | 'ready' | 'failed' = 'idle';
let indexPromise: Promise<void> | null = null;
let indexLoadFailed = false;

// Both search surfaces share semantic and literal/regex modes.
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
  paintModeBars();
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

// Palette icons, embedded verbatim from their sources: link-external is a
// VS Code codicon; keycap glyphs are Lucide (corner-down-left, arrow-up,
// arrow-down, arrow-right-to-line) — stroke icons read better at keycap
// size than filled ones.
const I_EXTERNAL =
  '<svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M15 9.5V12.5C15 13.879 13.879 15 12.5 15H3.5C2.121 15 1 13.879 1 12.5V3.5C1 2.121 2.121 1 3.5 1H6.5C6.776 1 7 1.224 7 1.5C7 1.776 6.776 2 6.5 2H3.5C2.673 2 2 2.673 2 3.5V12.5C2 13.327 2.673 14 3.5 14H12.5C13.327 14 14 13.327 14 12.5V9.5C14 9.224 14.224 9 14.5 9C14.776 9 15 9.224 15 9.5ZM14.5 1H9.5C9.224 1 9 1.224 9 1.5C9 1.776 9.224 2 9.5 2H13.293L9.147 6.146C8.952 6.341 8.952 6.658 9.147 6.853C9.245 6.951 9.373 6.999 9.501 6.999C9.629 6.999 9.757 6.95 9.855 6.853L14.001 2.707V6.5C14.001 6.776 14.225 7 14.501 7C14.777 7 15.001 6.776 15.001 6.5V1.5C15.001 1.224 14.777 1 14.501 1H14.5Z"/></svg>';
const K_RETURN =
  '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 4v7a4 4 0 0 1-4 4H4"/><path d="m9 10-5 5 5 5"/></svg>';
const K_TAB =
  '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 12H3"/><path d="m11 18 6-6-6-6"/><path d="M21 5v14"/></svg>';

// A keycap: fixed rounded square, flex-centered so glyphs LOOK centered.
function key(glyph: string): string {
  return `<kbd class="kbar-key">${glyph}</kbd>`;
}

function modeBarHTML(): string {
  return `<div class="kbar-modes">
    <span class="kbar-options" role="group" aria-label="Match" hidden>
      <button type="button" data-gopt="case" class="kbar-mode" aria-label="Match case" title="Match case">
        <span class="kbar-match-glyph" aria-hidden="true">Aa</span>
      </button>
      <button type="button" data-gopt="word" class="kbar-mode" aria-label="Whole words" title="Match whole words">
        <span class="kbar-match-glyph" aria-hidden="true">ab</span>
      </button>
      <button type="button" data-gopt="regex" class="kbar-mode" aria-label="Regex" title="Use a regular expression">
        <span class="kbar-match-glyph" aria-hidden="true">.*</span>
      </button>
    </span>
    <span class="kbar-mode-group" role="group" aria-label="Search mode">
      <button type="button" data-mode="smart" class="kbar-mode" title="Semantic search">Semantic</button>
      <button type="button" data-mode="grep" class="kbar-mode" title="Pattern search">Pattern</button>
    </span>
  </div>`;
}

function paintModeBars(): void {
  document.querySelectorAll<HTMLButtonElement>('.kbar-mode-group [data-mode]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.mode === searchMode));
  });
  document.querySelectorAll<HTMLElement>('.kbar-options').forEach((options) => {
    options.hidden = searchMode !== 'grep';
    options.querySelectorAll<HTMLButtonElement>('[data-gopt]').forEach((button) => {
      const key = button.dataset.gopt as keyof typeof grepOpts;
      button.setAttribute('aria-pressed', String(grepOpts[key]));
    });
  });
}

function wireModeBar(container: HTMLElement, onChange: () => void): void {
  container.addEventListener('click', (e) => {
    const mb = (e.target as HTMLElement).closest('[data-mode]') as HTMLElement | null;
    const gb = (e.target as HTMLElement).closest('[data-gopt]') as HTMLElement | null;
    if (mb) setMode(mb.dataset.mode as SearchMode);
    else if (gb) {
      const k = gb.dataset.gopt as keyof typeof grepOpts;
      grepOpts[k] = !grepOpts[k];
      paintModeBars();
    } else return;
    onChange();
  });
  paintModeBars();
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
    indexLoadFailed = false;
    indexPromise = fetch('/search/index.json')
      .then((response) => {
        if (!response.ok) throw new Error('Search index unavailable');
        return response.json();
      })
      .then((j) => {
        j.entries.forEach((e: Entry) => {
          e.x = `${e.t} ${e.h || ''} ${e.o}`.toLowerCase();
          e.s = e.o.slice(0, 180);
        });
        indexFacets = collectFacetPages(j.entries);
        index = j;
      })
      .catch(() => {
        indexLoadFailed = true;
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

function patternText(entry: Entry): string {
  return entry.o + (entry.p ?? '');
}

function patternHits(entries: Entry[], pattern: RegExp) {
  return entries.map((entry) => {
    const matches = patternText(entry).matchAll(pattern);
    let count = 0;
    while (!matches.next().done) count++;
    return { entry, count };
  }).filter((hit) => hit.count > 0)
    .sort((a, b) => b.count - a.count);
}

function formatMatchCount(count: number): string {
  return `${count} ${count === 1 ? 'match' : 'matches'}`;
}

function resultTitle(entry: Entry, heading = entry.h): string {
  return esc(entry.t) + (heading ? `<span class="kbar-crumb"> › ${esc(heading)}</span>` : '');
}

function resultMeta(entry: Entry, indicators: string): string {
  const date = entry.d ? esc(entry.d) : '';
  if (!date && !indicators) return '';
  return `<span class="search-result-meta">
    ${date ? `<time class="search-result-date" datetime="${date}">${date}</time>` : ''}
    ${indicators ? `<span class="search-result-indicators">${indicators}</span>` : ''}
  </span>`;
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

// ── cloud rerank (Workers AI cross-encoder) ──

const RERANK_DEPTH = 30;
const saveData = (navigator as any).connection?.saveData === true;
let cloudState: 'ok' | 'failed' = 'ok';
let cloudStrikes = 0; // network flakes are forgiven once; server errors fail hard
let pageRepaint: (() => void) | null = null; // /search page re-render hook
let pageMessageRepaint: (() => void) | null = null;

type SearchSurface = 'palette' | 'page';
interface RerankRequest {
  key: string;
  controller: AbortController;
  scores?: number[];
}
const rerankRequests: Partial<Record<SearchSurface, RerankRequest>> = {};

function rerankKey(text: string, scopes: string[], tags: string[]): string {
  return `${text}\u0000${scopes.join(',')}\u0000${tags.join(',')}`;
}

// Cloud is gone for this session: fall back to on-device ranking — the
// one case that justifies the model download. Save-Data users stay
// lexical-only rather than being handed a 7.7MB bill.
function cloudFailed(hard: boolean): void {
  if (cloudState === 'failed') return;
  if (!hard && ++cloudStrikes < 2) return;
  cloudState = 'failed';
  if (!saveData) loadModel();
}

function scheduleRerank(surface: SearchSurface, key: string, text: string, cands: Result[]): void {
  rerankRequests[surface]?.controller.abort();
  const controller = new AbortController();
  const request: RerankRequest = { key, controller };
  rerankRequests[surface] = request;
  const delay = setTimeout(() => {
    const timer = setTimeout(() => controller.abort('timeout'), 5000);
    fetch('/api/rerank', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        q: text,
        docs: cands.map(
          (r) => `${r.entry.t}${r.entry.h ? ' › ' + r.entry.h : ''}\n${r.entry.o.slice(0, 1500)}`
        ),
      }),
      signal: controller.signal,
    })
      .then(async (res) => {
        if (controller.signal.aborted) return;
        if (!res.ok) return cloudFailed(true);
        const j = await res.json();
        if (controller.signal.aborted) return;
        if (
          !Array.isArray(j.scores) ||
          j.scores.length !== cands.length ||
          !j.scores.every((score: unknown) => typeof score === 'number' && score >= 0 && score <= 1)
        ) {
          return cloudFailed(true);
        }
        cloudStrikes = 0;
        request.scores = j.scores;
        if (surface === 'page') pageRepaint?.();
        else if (open) render();
      })
      .catch(() => {
        // aborts by a newer query are not failures; timeouts and network
        // errors are (soft — two strikes before falling back)
        if (rerankRequests[surface] !== request) return;
        delete rerankRequests[surface];
        if (!controller.signal.aborted || controller.signal.reason === 'timeout') cloudFailed(false);
      })
      .finally(() => clearTimeout(timer));
  }, 220);
  controller.signal.addEventListener('abort', () => clearTimeout(delay), { once: true });
}

// Entry point for palette + /search page: lexical results now, upgraded
// in place by whichever better ranker is available — cached cloud scores,
// or the local semantic blend once the fallback model is ready.
function smartResults(surface: SearchSurface, text: string, scopes: string[], tags: string[], limit: number): Result[] {
  const cloudable =
    searchMode === 'smart' && cloudState === 'ok' && modelState !== 'ready' && !!text;
  if (!cloudable) return runSearch(text, scopes, tags, limit);
  const cands = runSearch(text, scopes, tags, Math.max(limit, RERANK_DEPTH));
  if (!cands.length) {
    // The cross-encoder can only rerank candidates. Try local retrieval
    // for meaningful queries with no keyword match, without sending an empty request.
    if (!saveData && !hasOnlyRepeatedLetterRuns(terms(text)) && runSearch('', scopes, tags, 1).length) {
      loadModel();
    }
    return [];
  }
  const head = cands.slice(0, RERANK_DEPTH);
  const tail = cands.slice(RERANK_DEPTH);
  const key = rerankKey(text, scopes, tags);
  const request = rerankRequests[surface];
  if (request?.key !== key) scheduleRerank(surface, key, text, head);
  const scores = request?.key === key ? request.scores : undefined;
  if (!scores) return cands.slice(0, limit); // lexical order until scores land
  // Cross-encoder sigmoids run conservative (a clearly-relevant pair can
  // score ~0.5): sqrt stretches them toward the cosine-confidence scale
  // the weak-match thresholds were calibrated for, without changing the order.
  const ranked = head
    .map((r, i) => ({ ...r, conf: Math.sqrt(scores[i]) }))
    .sort(compareResults);
  return [...ranked, ...tail].slice(0, limit);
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

function isFilterCompletionKey(event: KeyboardEvent, field: HTMLInputElement, prefix: string | null): boolean {
  if (!prefix || event.shiftKey) return false;
  return event.key === 'Tab' || (
    event.key === ' ' &&
    prefix.length > 1 &&
    field.selectionStart === field.value.length &&
    field.selectionEnd === field.value.length
  );
}

// Phone keyboards can insert a space without sending a Space keydown.
function wireSearchInput(
  field: HTMLInputElement,
  update: () => void,
  completeTypedSpace: (prefix: string) => boolean
): void {
  let literalSpace = false;
  field.addEventListener('keydown', (event) => {
    literalSpace = event.key === ' ' && event.shiftKey;
  });
  field.addEventListener('keyup', () => { literalSpace = false; });
  field.addEventListener('beforeinput', () => {
    if (field.selectionStart !== field.selectionEnd) literalSpace = true;
  });
  field.addEventListener('input', (inputEvent) => {
    const event = inputEvent as InputEvent;
    const keepLiteral = literalSpace;
    literalSpace = false;
    if (event.isComposing) return;
    if (!keepLiteral && event.inputType === 'insertText' && event.data === ' ' &&
        field.selectionStart === field.value.length && field.selectionEnd === field.value.length) {
      const prefix = pendingToken(field.value.slice(0, -1));
      if (prefix && prefix.length > 1 && completeTypedSpace(prefix)) return;
    }
    update();
  });
  field.addEventListener('compositionend', update);
}

function filterSuggestions(pending: string): { chip: Chip; description: string }[] {
  const part = pending.slice(1).toLowerCase();
  if (pending.startsWith('@')) {
    return [
      ...INTERNAL_SCOPES.map((value) => ({
        chip: { kind: 'scope' as const, value },
        description: `Search ${value} only`,
      })),
      ...Object.entries(EXTERNAL).map(([value, destination]) => ({
        chip: { kind: 'external' as const, value },
        description: destination.search
          ? `Search my ${destination.name}`
          : `Open my ${destination.name}`,
      })),
    ].filter(({ chip }) => chip.value.startsWith(part));
  }
  return knownTags().filter((value) => value.startsWith(part)).map((value) => ({
    chip: { kind: 'tag', value },
    description: 'Filter by tag',
  }));
}

function sectionOf(e: Entry): string {
  const seg = e.u.split('/')[1] || '';
  if (['blog', 'notes', 'research', 'now'].includes(seg)) return seg;
  return e.u === '/' || e.u.startsWith('/#') ? 'home' : seg || 'home';
}

function collectFacetPages(entries: Entry[]): {
  docsBySection: Map<string, Set<string>>;
  docsByTag: Map<string, Set<string>>;
} {
  const docsBySection = new Map<string, Set<string>>();
  const docsByTag = new Map<string, Set<string>>();
  const addPage = (facet: Map<string, Set<string>>, key: string, doc: string) => {
    if (!facet.has(key)) facet.set(key, new Set());
    facet.get(key)!.add(doc);
  };

  entries.forEach((entry) => {
    const doc = entry.u.split('#')[0];
    addPage(docsBySection, sectionOf(entry), doc);
    (entry.g || []).forEach((tag) => addPage(docsByTag, tag, doc));
  });

  return { docsBySection, docsByTag };
}

// ── scoring ──

function terms(text: string): string[] {
  return text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 1);
}

function distinctQueryWords(text: string): string {
  return [...new Set(text.toLowerCase().trim().split(/\s+/))].join(' ');
}

function hasOnlyRepeatedLetterRuns(queryTerms: string[]): boolean {
  return queryTerms.length > 0 && queryTerms.every((term) => /(\p{L})\1{4,}/u.test(term));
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

function compareResults(a: Result, b: Result): number {
  if (a.conf === null && b.conf === null) return b.score - a.score;
  if (a.conf === null) return 1;
  if (b.conf === null) return -1;
  return b.conf - a.conf || b.score - a.score;
}

function runSearch(text: string, scopes: string[], tags: string[], limit = 5): Result[] {
  if (!index) return [];
  let pool = index.entries;
  if (scopes.length) pool = pool.filter((e) => scopes.includes(sectionOf(e)));
  if (tags.length) pool = pool.filter((e) => tags.every((t) => (e.g || []).includes(t)));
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
    searchMode === 'smart' &&
    hasOnlyRepeatedLetterRuns(qTerms) &&
    !pool.some((entry) => qTerms.some((term) => entry.x.includes(term)))
  ) {
    return [];
  }
  const lex = bm25(pool, qTerms);
  const maxLex = Math.max(...lex, 1e-6);

  let ranked: Result[];
  if (model && modelState === 'ready' && searchMode === 'smart') {
    const qv = embed(model, distinctQueryWords(text));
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
      if (rawTerms.length >= 2 && e.x.includes(phrase)) s += 0.1;
      if (qTerms.some((t) => e.t.toLowerCase().includes(t))) s += 0.06;
      return { entry: e, score: s, conf: calibrate(sem[i]) };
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

function writeSearchMode(params: URLSearchParams): void {
  params.set('mode', searchMode === 'grep' ? 'pattern' : 'semantic');
  for (const [option, enabled] of Object.entries(grepOpts)) {
    if (searchMode === 'grep' && enabled) params.set(option, '1');
    else params.delete(option);
  }
}

// URL of the full-results page for the current query state.
function seeAllUrl(text: string, scopes: string[], tags: string[]): string {
  const p = new URLSearchParams();
  if (text.trim()) p.set('q', text);
  if (scopes.length) p.set('in', scopes.join(','));
  if (tags.length) p.set('tags', tags.join(','));
  writeSearchMode(p);
  return `/search/?${p.toString()}`;
}

// ── UI ──

// Empty-state shortcuts fill the input with a filter or command prefix.
const MACROS = [
  { sigil: '@', d: 'Search a section or profile' },
  { sigil: '#', d: 'Filter by tag' },
  { sigil: '/', d: 'Browse commands' },
];

type Row =
  | { kind: 'nav'; u: string }
  | { kind: 'external'; url: string }
  | { kind: 'commit'; chip: Chip }
  | { kind: 'run'; run: () => void; keep?: boolean; command?: string };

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
  void copyText(bib, 'BibTeX');
}

// Slash commands are ACTIONS only; anything that merely moves you
// somewhere lives in the @ command space (which doubles as focused
// search). Available when the input starts with "/".
// /calendar: native Cal.com booking. The embed SDK is loaded lazily on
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

const COMMANDS: { c: string; d: string; make: () => Extract<Row, { kind: 'run' }> }[] = [
  {
    c: CAL_COMMAND,
    d: 'Open my booking calendar',
    make: () => ({ kind: 'run', run: openCalBooking }),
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
    make: () => ({ kind: 'run', run: () => copyText(CONTACT_EMAIL, 'email') }),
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
    c: '/mcp',
    d: 'Copy the URL for the MCP endpoint',
    make: () => ({ kind: 'run', run: () => copyText(MCP_URL, 'MCP endpoint') }),
  },
  {
    c: '/url',
    d: 'Copy URL for this page',
    make: () => ({ kind: 'run', run: () => copyText(location.href.replace(/[?#].*$/, ''), 'link') }),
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
    c: '/pattern',
    d: 'Use pattern search',
    make: () => ({ kind: 'run', keep: true, run: () => switchPaletteMode('grep') }),
  },
  {
    c: '/semantic',
    d: 'Use semantic search',
    make: () => ({ kind: 'run', keep: true, run: () => switchPaletteMode('smart') }),
  },
  {
    c: '/sudo',
    d: 'Request elevated privileges',
    make: () => ({ kind: 'run', run: () => toast('Nice try. This incident will be reported.') }),
  },
];

if (isLocalPreview) {
  COMMANDS.push({
    c: '/fonts',
    d: 'Open the font lab',
    make: () => ({ kind: 'run', run: toggleFontLab }),
  });
}

let overlay: HTMLDivElement | null = null;
let palette: HTMLDivElement;
let input: HTMLInputElement;
let list: HTMLUListElement;
let modeBar: HTMLDivElement;
let commandBar: HTMLDivElement;
let fullSearchLink: HTMLAnchorElement;
let enterHint: HTMLElement;
let escapeHint: HTMLElement;
let paletteMessage: HTMLParagraphElement;
let paletteResultsMessage: SearchMessage | null = null;
let progressEl: HTMLDivElement;
let chipsEl: HTMLSpanElement;
let open = false;
let active = 0;
let current: Row[] = [];
let renderedQuery = '';
let previousFocus: HTMLElement | null = null;
let previousOverflow = '';
// An unfinished search comes back selected. Command input is tracked separately.
let lastQuery = '';
let paletteChangedMode = false;
const compactSearchUI = matchMedia('(max-width: 640px), (pointer: coarse)');

function setPaletteView(view: 'search' | 'commands'): void {
  if (palette.dataset.view === view) return;
  const commands = view === 'commands';
  palette.dataset.view = view;
  modeBar.hidden = commands;
  chipsEl.hidden = commands;
  commandBar.hidden = !commands;
  fullSearchLink.hidden = commands;
  progressEl.hidden = commands;
  input.setAttribute('aria-label', commands ? 'Filter commands' : 'Search');
  list.setAttribute('aria-label', commands ? 'Command results' : 'Search results');
  enterHint.textContent = commands ? 'Run' : 'Open';
  escapeHint.textContent = commands ? 'Back' : 'Close';
}

function returnToSearch(): void {
  input.value = lastQuery;
  render();
  input.focus();
  if (input.value) input.select();
}

function switchPaletteMode(m: SearchMode): void {
  paletteChangedMode ||= m !== searchMode;
  setMode(m);
  returnToSearch();
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function matchIndicator(pct: number | null): string {
  if (pct === null) return '';
  const label = `${pct}% share of relevance among scored results`;
  return `<span class="kbar-conf" role="img" aria-label="${label}" title="${label}">
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <circle class="ring-bg" cx="16" cy="16" r="13.5"></circle>
      <circle class="ring-fg" cx="16" cy="16" r="13.5" pathLength="100"
        stroke-dasharray="${pct} 100" transform="rotate(-90 16 16)"></circle>
      <text class="ring-num" x="16" y="16" text-anchor="middle" dominant-baseline="central">${pct}%</text>
    </svg>
  </span>`;
}

// The palette drops low shares. Full results keep every eligible row and
// calculate shares across the current page.
function resultShares<T>(
  rows: T[],
  confidenceOf: (row: T) => number | null,
  dropLowShares = true
): { row: T; pct: number | null }[] {
  const confidence = rows.map(confidenceOf);
  const scored = confidence.filter((conf) => conf !== null);
  const sharesBeforePruning = shares(scored);
  const kept = dropLowShares
    ? shares(scored.filter((_, index) => sharesBeforePruning[index] > 1))
    : sharesBeforePruning;
  const visible: { row: T; pct: number | null }[] = [];
  let scoreIndex = 0;
  let shareIndex = 0;
  rows.forEach((row, index) => {
    if (confidence[index] === null) {
      visible.push({ row, pct: null });
      return;
    }
    const share = sharesBeforePruning[scoreIndex++];
    if (!dropLowShares || share > 1) visible.push({ row, pct: kept[shareIndex++] || null });
  });
  return visible;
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

function pageCountHTML(count: number): string {
  return `<span class="item-count"><span aria-hidden="true">${count}</span><span class="visually-hidden">${formatPageCount(count)}</span></span>`;
}

function pageCountHeading(label: string): string {
  return `<span title="${esc(label)}"><span aria-hidden="true">#</span><span class="visually-hidden">${esc(label)}</span></span>`;
}

function pageUnitHTML(count: number): string {
  const label = count === 1 ? 'page' : 'pages';
  return `<span class="sp-page-unit">${label}</span><abbr class="sp-short-page-unit" title="${label}" aria-label="${label}">pg.</abbr>`;
}

function chipHTML(chip: Chip, index: number): string {
  const label = esc(chipLabel(chip));
  const arrow = chip.kind === 'external' ? ' <span aria-hidden="true">↗</span>' : '';
  return `<span class="kbar-chip ruled-highlight"><span>${label}${arrow}</span><button type="button" data-chip="${index}" aria-label="Remove ${label}">×</button></span>`;
}

function renderChips(): void {
  chipsEl.innerHTML = chips.map(chipHTML).join('');
}

function buildUI(): void {
  if (overlay) return;
  overlay = document.createElement('div');
  overlay.className = 'kbar-overlay';
  overlay.innerHTML = `
    <div class="kbar" role="dialog" aria-modal="true" aria-label="Search and commands">
      <div class="kbar-progress"><span></span></div>
      <div class="kbar-inputrow">
        <div class="kbar-query">
          <span class="kbar-chiprow"></span>
          <input class="kbar-input" type="text" autocomplete="off" autocapitalize="none"
                 enterkeyhint="search" spellcheck="false"
                 placeholder="Search, or type @, #, or /" aria-label="Search"
                 role="combobox" aria-autocomplete="list" aria-expanded="false"
                 aria-controls="kbar-results" />
        </div>
        ${modeBarHTML()}
      </div>
      <button type="button" class="kbar-close" aria-label="Close search">
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m18 6-12 12M6 6l12 12"/></svg>
      </button>
      <div class="kbar-commandbar" hidden>Commands</div>
      <p class="search-message" role="status" hidden></p>
      <ul class="kbar-results" id="kbar-results" role="listbox" aria-label="Search results"></ul>
      <div class="kbar-footer">
        <div class="kbar-hints">
          <span class="kbar-row-hint">Select ${key(K_UP)}${key(K_DOWN)}</span>
          <span class="kbar-row-hint"><span class="kbar-hint-enter">Open</span> ${key(K_RETURN)}</span>
          <span class="kbar-row-hint">Complete ${key(K_TAB)}</span>
          <span><span class="kbar-hint-escape">Close</span> ${key('esc')}</span>
        </div>
        <a class="kbar-full-search" href="/search/">Full search <span aria-hidden="true">→</span></a>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  palette = overlay.querySelector('.kbar')!;
  input = overlay.querySelector('.kbar-input')!;
  list = overlay.querySelector('.kbar-results')!;
  modeBar = overlay.querySelector('.kbar-modes')!;
  commandBar = overlay.querySelector('.kbar-commandbar')!;
  fullSearchLink = overlay.querySelector('.kbar-full-search')!;
  enterHint = overlay.querySelector('.kbar-hint-enter')!;
  escapeHint = overlay.querySelector('.kbar-hint-escape')!;
  paletteMessage = overlay.querySelector('.search-message')!;
  progressEl = overlay.querySelector('.kbar-progress')!;
  chipsEl = overlay.querySelector('.kbar-chiprow')!;

  overlay.querySelector('.kbar-close')!.addEventListener('click', closePalette);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closePalette();
  });
  wireModeBar(modeBar, () => {
    paletteChangedMode = true;
    render();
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
  const completeFilter = (exact: string | null, spaceInserted = false) => {
    const selected = current[active];
    const row = selected?.kind === 'commit' ? selected : current.find((candidate) =>
      candidate.kind === 'commit' && chipLabel(candidate.chip) === exact?.toLowerCase());
    if (!row) return false;
    if (spaceInserted) input.value = input.value.slice(0, -1);
    activateRow(row, false);
    return true;
  };
  wireSearchInput(input, render, (prefix) => completeFilter(prefix, true));

  const rowIndex = (e: MouseEvent): number => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('[role="option"]');
    return row ? Number(row.id.slice('kbar-opt-'.length)) : -1;
  };
  list.addEventListener('mousemove', (e) => {
    const i = rowIndex(e);
    if (i < 0 || i === active) return;
    active = i;
    paintActive();
  });
  list.addEventListener('mousedown', (e) => {
    if (rowIndex(e) >= 0) e.preventDefault();
  });
  list.addEventListener('click', (e) => {
    const row = current[rowIndex(e)];
    if (row) activateRow(row, e.metaKey || e.ctrlKey);
  });

  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const selected = current[active];
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && current.length) {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      active = active < 0
        ? (step > 0 ? 0 : current.length - 1)
        : (active + step + current.length) % current.length;
      paintActive(true);
    } else if (e.key === 'Enter' && selected) {
      e.preventDefault();
      activateRow(selected, e.metaKey || e.ctrlKey);
    } else if (isFilterCompletionKey(e, input, pendingToken(input.value))) {
      if (completeFilter(e.key === ' ' ? pendingToken(input.value) : null)) e.preventDefault();
    } else if (
      e.key === 'Tab' &&
      !e.shiftKey &&
      selected?.kind === 'run' &&
      selected.command &&
      input.value.trim() !== selected.command
    ) {
      e.preventDefault();
      input.value = selected.command;
      render();
    } else if (
      e.key === 'Backspace' &&
      input.selectionStart === 0 &&
      input.selectionEnd === 0 &&
      chips.length &&
      palette.dataset.view !== 'commands'
    ) {
      e.preventDefault();
      chips.pop();
      renderChips();
      render();
    }
  });

  overlay.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || e.defaultPrevented) return;
    const focusable = Array.from(overlay!.querySelectorAll<HTMLElement>(
      'input, button:not(:disabled), a[href]'
    )).filter((el) => !el.closest('[hidden]'));
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && e.target === first) {
      e.preventDefault();
      last?.focus();
    } else if (!e.shiftKey && e.target === last) {
      e.preventDefault();
      first?.focus();
    }
  });
}

function activateRow(row: Row, newTab: boolean): void {
  if (row.kind === 'run') {
    row.run();
    if (!row.keep) closePalette();
    return;
  }
  if (row.kind === 'commit') {
    addChip(row.chip);
    const pending = pendingToken(input.value);
    if (pending) input.value = input.value.slice(0, -pending.length);
    renderChips();
    render();
    input.focus();
    return;
  }
  if (row.kind === 'external') {
    window.open(row.url, '_blank', 'noopener');
    lastQuery = '';
    chips = [];
    closePalette();
    return;
  }
  try {
    sessionStorage.setItem('kbar-flash', row.u);
  } catch {}
  lastQuery = '';
  chips = [];
  if (newTab) window.open(row.u, '_blank', 'noopener');
  else {
    const [path] = row.u.split('#');
    location.assign(row.u);
    if (path === location.pathname) flashTarget(row.u);
  }
  closePalette();
}

function paintActive(scroll = false): void {
  const selected = list.querySelector<HTMLElement>(`#kbar-opt-${active}`);
  list.querySelectorAll<HTMLElement>('[role="option"]').forEach((li) => {
    li.classList.toggle('active', li === selected);
    li.setAttribute('aria-selected', String(li === selected));
  });
  input.setAttribute('aria-expanded', String(current.length > 0));
  if (selected) input.setAttribute('aria-activedescendant', selected.id);
  else input.removeAttribute('aria-activedescendant');
  if (scroll) selected?.scrollIntoView({ block: 'nearest' });
}

interface SearchMessage {
  kind: 'empty' | 'weak' | 'error' | 'loading';
  text: string;
}

const INVALID_REGEX: SearchMessage = {
  kind: 'error',
  text: 'Invalid regular expression. Edit the pattern or turn off Regex.',
};

function setSearchMessage(element: HTMLElement, message: SearchMessage | null): void {
  const text = message?.text ?? '';
  if (element.textContent !== text) element.textContent = text;
  if (message) element.dataset.kind = message.kind;
  else delete element.dataset.kind;
  element.hidden = message === null;
}

function paintPaletteMessage(): void {
  setSearchMessage(paletteMessage, paletteResultsMessage ??
    (palette.dataset.view === 'search' ? modelProgressMessage() : null));
}

function indexMessage(): SearchMessage {
  return indexLoadFailed
    ? { kind: 'error', text: 'Search could not load. Reload the page to try again.' }
    : { kind: 'loading', text: 'Loading search…' };
}

function noResults(text: string): SearchMessage {
  return {
    kind: 'empty',
    text: text ? 'No results.' : 'No results with these filters.',
  };
}

function semanticMessage(results: Result[], text: string): SearchMessage | null {
  if (!results.length) {
    if (text && searchMode === 'smart' && modelState === 'loading')
      return { kind: 'loading', text: 'Looking for results…' };
    return noResults(text);
  }
  const confidence = results[0].conf;
  if (confidence === null) return null;
  if (confidence < 0.22) return noResults(text);
  return confidence < 0.35
    ? { kind: 'weak', text: 'Showing possibly related results.' }
    : null;
}

function modelProgressMessage(): SearchMessage | null {
  if (searchMode !== 'smart' || modelState !== 'loading') return null;
  return { kind: 'loading', text: `Improving results (${Math.round(modelProgress * 100)}%)` };
}

function onModelProgress(): void {
  const settled = modelState === 'ready' || modelState === 'failed';
  if (settled) pageRepaint?.();
  else pageMessageRepaint?.();
  if (!open || !overlay) return;
  const searching = palette.dataset.view === 'search';
  if (searching) paintPaletteMessage();
  const bar = progressEl.querySelector('span') as HTMLSpanElement;
  if (modelState === 'loading') {
    progressEl.classList.add('determinate');
    bar.style.width = `${Math.round(modelProgress * 100)}%`;
  } else {
    progressEl.classList.remove('determinate');
    bar.style.width = '';
    if (settled && searching && (input.value.trim() || chips.length)) render();
  }
}

function knownTags(): string[] {
  return indexFacets ? [...indexFacets.docsByTag.keys()].sort() : [];
}

function rowHTML(
  i: number,
  title: string,
  snippet: string,
  right: string
): string {
  return `
    <li class="kbar-item" role="option" id="kbar-opt-${i}">
      <div class="kbar-main">
        <span class="kbar-title">${title}</span>
        <span class="kbar-snippet">${snippet}</span>
      </div>
      ${right}
    </li>`;
}

function rowKey(row: Row | undefined): string | undefined {
  switch (row?.kind) {
    case 'commit': return chipLabel(row.chip);
    case 'nav': return row.u;
    case 'external': return row.url;
    case 'run': return row.command;
  }
}

function render(): void {
  const raw = input.value;
  const selectedKey = renderedQuery === raw ? rowKey(current[active]) : undefined;
  renderedQuery = raw;
  const rows: Row[] = [];
  const html: string[] = [];
  let message: SearchMessage | null = null;
  const showRows = (initial = 0) => {
    const selected = selectedKey ? rows.findIndex((row) => rowKey(row) === selectedKey) : -1;
    current = rows;
    active = selected < 0 ? initial : selected;
    list.innerHTML = html.join('');
    if (selected < 0) list.scrollTop = 0;
    paintActive(selected >= 0);
  };

  // Only a single leading slash token opens the command view.
  if (/^\/[a-z-]*\s*$/i.test(raw)) {
    setPaletteView('commands');
    const part = raw.trim().toLowerCase().replace(/^\/standard$/, '/pattern');
    COMMANDS.filter((c) => c.c.startsWith(part)).forEach((c) => {
      rows.push({ ...c.make(), command: c.c });
      html.push(
        rowHTML(
          rows.length - 1,
          `<span class="kbar-cmd">${esc(c.c)}</span>`,
          esc(c.d),
          `<span class="kbar-go">${key(K_RETURN)}</span>`
        )
      );
    });
    paletteResultsMessage = rows.length ? null : {
      kind: 'empty',
      text: 'No matching commands.',
    };
    paintPaletteMessage();
    showRows(part === '/' ? -1 : 0);
    return;
  }

  setPaletteView('search');
  lastQuery = raw;
  const pending = pendingToken(raw);
  const suggestions = pending ? filterSuggestions(pending) : [];
  // A recognized trailing filter is separate from the query in either mode.
  // A trailing space (Shift+Space for an exact filter) keeps the token literal.
  const completingFilter = pending !== null && (suggestions.length > 0 || pending.length === 1);
  const text = (completingFilter ? raw.slice(0, -pending.length) : raw).trim();
  const scopes = chips.filter((c) => c.kind === 'scope').map((c) => c.value);
  const tags = chips.filter((c) => c.kind === 'tag').map((c) => c.value);
  const externalChip = chips.find((c) => c.kind === 'external');
  fullSearchLink.href = seeAllUrl(completingFilter ? text : raw, scopes, tags);

  // completion suggestions for a filter being typed
  const showPageCounts = indexFacets && suggestions.some(({ chip }) => chip.kind !== 'external');
  if (showPageCounts) {
    const label = pending?.startsWith('#') ? 'Tags' : 'Sections';
    const unit = label === 'Tags' ? 'Pages with this tag' : 'Pages in this section';
    html.push(`<li class="kbar-label count-heading" aria-hidden="true"><span>${label}</span>${pageCountHeading(unit)}</li>`);
  }
  suggestions.forEach(({ chip, description }, i) => {
    let indicator = '';
    if (chip.kind === 'external') {
      if (showPageCounts && suggestions[i - 1]?.chip.kind !== 'external') {
        html.push('<li class="kbar-label" aria-hidden="true">Elsewhere</li>');
      }
    } else if (indexFacets) {
      const facets = chip.kind === 'scope' ? indexFacets.docsBySection : indexFacets.docsByTag;
      indicator = pageCountHTML(facets.get(chip.value)?.size ?? 0);
    }
    rows.push({ kind: 'commit', chip });
    html.push(
      rowHTML(
        rows.length - 1,
        `<span class="kbar-cmd">${esc(chipLabel(chip))}</span>`,
        esc(description),
        indicator
      )
    );
  });
  if (!index && pending?.startsWith('#') && !text) {
    message = indexMessage();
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

  if (!raw.trim() && chips.length === 0) {
    html.push('<li class="kbar-label">Start with</li>');
    MACROS.forEach((m) => {
      rows.push({
        kind: 'run',
        keep: true,
        run: () => {
          input.value = m.sigil;
          render();
          input.focus();
        },
      });
      html.push(
        rowHTML(
          rows.length - 1,
          `<span class="kbar-cmd">${esc(m.sigil)}</span>`,
          esc(m.d),
          `<span class="kbar-go">${key(K_RETURN)}</span>`
        )
      );
    });
  } else if (!externalChip && (text || scopes.length || tags.length)) {
    if (!index) {
      message = indexMessage();
    } else if (searchMode === 'grep' && text) {
      // grep mode in the palette: literal/regex matches, ranked by count
      const re = buildGrepRegex(text);
      if (!re) {
        message = INVALID_REGEX;
      } else {
        let pool = index.entries;
        if (scopes.length) pool = pool.filter((e) => scopes.includes(sectionOf(e)));
        if (tags.length) pool = pool.filter((e) => tags.every((t) => (e.g || []).includes(t)));
        const hits = patternHits(pool, re).slice(0, 5);
        if (hits.length === 0 && !completingFilter) message = noResults(text);
        hits.forEach((h) => {
          rows.push({ kind: 'nav', u: h.entry.u });
          const ex = excerptsOf(patternText(h.entry), [re], 1);
          html.push(
            rowHTML(
              rows.length - 1,
              resultTitle(h.entry),
              ex.length ? markMatches(ex[0], [re]) : esc(h.entry.s),
              resultMeta(h.entry, `<span class="kbar-kind">${formatMatchCount(h.count)}</span>`)
            )
          );
        });
      }
    } else {
      const sections = new Set<string>();
      const results = smartResults('palette', text, scopes, tags, RERANK_DEPTH)
        .filter(({ entry }) => {
          const section = `${entry.u.split('#')[0]}\u0000${entry.h ?? ''}`;
          if (sections.has(section)) return false;
          sections.add(section);
          return true;
        })
        .slice(0, 5);
      const regexes = termRegexes(terms(text));
      const matchMessage = semanticMessage(results, text);
      if (!completingFilter || (matchMessage?.kind !== 'empty' && matchMessage?.kind !== 'weak')) {
        message = matchMessage;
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
               <span>Go to ${esc(s[0].toUpperCase() + s.slice(1))}</span> <span class="kbar-more-arrow">→</span>
             </li>`
          );
        });
        tags.forEach((t) => {
          rows.push({ kind: 'nav', u: `/tags/${encodeURIComponent(t)}/` });
          html.push(
            `<li class="kbar-item kbar-more kbar-goto" role="option" id="kbar-opt-${rows.length - 1}">
               <span>Go to everything tagged #${esc(t)}</span> <span class="kbar-more-arrow">→</span>
             </li>`
          );
        });
      }

      // Drop noise: anything whose share of confidence is ≤1% isn't worth
      // a row; redistribute shares over what remains.
      const shown = matchMessage?.kind === 'empty' ? [] : resultShares(results, (r) => r.conf);
      shown.forEach(({ row: r, pct }) => {
        rows.push({ kind: 'nav', u: r.entry.u });
        html.push(
          rowHTML(
            rows.length - 1,
            resultTitle(r.entry),
            markMatches(r.entry.s, regexes),
            resultMeta(r.entry, matchIndicator(pct))
          )
        );
      });
      // Offer browse links for any active scopes and tags.
      if (text) {
        scopes.forEach((s) => {
          rows.push({ kind: 'nav', u: `/${s === 'home' ? '' : s}` });
          html.push(
            `<li class="kbar-item kbar-more" role="option" id="kbar-opt-${rows.length - 1}">
               <span>Browse all of ${esc(s[0].toUpperCase() + s.slice(1))}</span> <span class="kbar-more-arrow">→</span>
             </li>`
          );
        });
        tags.forEach((t) => {
          rows.push({ kind: 'nav', u: `/tags/${encodeURIComponent(t)}/` });
          html.push(
            `<li class="kbar-item kbar-more" role="option" id="kbar-opt-${rows.length - 1}">
               <span>Browse everything tagged #${esc(t)}</span> <span class="kbar-more-arrow">→</span>
             </li>`
          );
        });
      }
    }
  }

  paletteResultsMessage = message;
  paintPaletteMessage();
  showRows();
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

function updatePaletteViewport(): void {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const compact = compactSearchUI.matches;
  palette.style.setProperty('--kbar-viewport-top', compact ? `${viewport.offsetTop}px` : '');
  palette.style.setProperty('--kbar-viewport-height', compact ? `${viewport.height}px` : '');
}

function openPalette(): void {
  if (open) return;
  buildUI();
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  previousOverflow = document.body.style.overflow;
  open = true;
  overlay!.classList.add('open');
  document.body.style.overflow = 'hidden';
  updatePaletteViewport();
  window.visualViewport?.addEventListener('resize', updatePaletteViewport);
  window.visualViewport?.addEventListener('scroll', updatePaletteViewport);
  // Restore the last search and its filters after closing the palette.
  input.value = lastQuery;
  renderChips();
  render();
  input.focus({ preventScroll: true });
  if (input.value) input.select();
  if (!index) loadIndex().then(() => { if (open) render(); });
}

function closePalette(): void {
  if (!overlay || !open) return;
  const restoreFocus = overlay.contains(document.activeElement);
  open = false;
  overlay.classList.remove('open');
  document.body.style.overflow = previousOverflow;
  window.visualViewport?.removeEventListener('resize', updatePaletteViewport);
  window.visualViewport?.removeEventListener('scroll', updatePaletteViewport);
  palette.style.removeProperty('--kbar-viewport-top');
  palette.style.removeProperty('--kbar-viewport-height');
  input.setAttribute('aria-expanded', 'false');
  input.removeAttribute('aria-activedescendant');
  if (restoreFocus && previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
  previousFocus = null;
  if (paletteChangedMode) pageRepaint?.();
  paletteChangedMode = false;
}

document.addEventListener('keydown', (e) => {
  if (e.isComposing) return;
  const t = e.target as HTMLElement;
  const typing =
    t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    open ? closePalette() : openPalette();
  } else if (e.key === '/' && !typing && !open) {
    e.preventDefault();
    const sp = document.getElementById('sp-input') as HTMLInputElement | null;
    if (sp) sp.focus();
    else openPalette();
  } else if (e.key === 'Escape' && open) {
    e.preventDefault();
    if (palette.dataset.view === 'commands') returnToSearch();
    else closePalette();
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

// Show the conventional shortcut for this platform. Either works in the handler.
const platform = (navigator as Navigator & { userAgentData?: { platform: string } })
  .userAgentData?.platform;
const appleKeyboard = /Mac|iPhone|iPad|iPod/i.test(platform || navigator.userAgent);
document.querySelectorAll<HTMLButtonElement>('.nav-search').forEach((button) => {
  button.setAttribute('aria-keyshortcuts', appleKeyboard ? 'Meta+K' : 'Control+K');
  const hint = button.querySelector('kbd');
  if (hint) hint.textContent = appleKeyboard ? '⌘K' : 'Ctrl+K';
});

// ── full results page (/search) ──

const RESULTS_PER_PAGE = 100;

function resultPageNumbers(current: number, total: number): number[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const start = Math.max(2, Math.min(current - 1, total - 4));
  return [1, start, start + 1, start + 2, start + 3, total];
}

function initSearchPage(): void {
  const root = document.getElementById('search-page');
  if (!root) return;
  const spInput = document.getElementById('sp-input') as HTMLInputElement;
  const spStatus = document.getElementById('sp-status')!;
  const countValue = document.getElementById('sp-count-value')!;
  const countMeasure = document.getElementById('sp-count-measure')!;
  const spMessage = document.getElementById('sp-message')!;
  const spResults = document.getElementById('sp-results')!;
  const spResultsBar = document.getElementById('sp-results-bar')!;
  const spResultsFooter = document.getElementById('sp-results-footer')!;
  const spOrders = document.getElementById('sp-orders')!;
  const spPagination = document.getElementById('sp-pagination')!;
  const spChips = document.getElementById('sp-chips')!;
  const spView = document.getElementById('sp-view')!;
  const viewButtons = [...spView.querySelectorAll<HTMLButtonElement>('[data-view]')];
  const sortControls = root.querySelector<HTMLElement>('[data-sort-controls]')!;
  const spFacets = document.getElementById('sp-facets')!;
  const facetList = document.getElementById('sp-facet-list')!;
  const narrowSearch = matchMedia('(max-width: 560px)');
  const railMeasure = root.querySelector<HTMLElement>('.sp-rail-measure')!;
  const measureRow = railMeasure.querySelector<HTMLElement>('.sp-facet')!;
  const measureCount = measureRow.querySelector<HTMLElement>('.sp-measure-count')!;
  let inlineFilters = narrowSearch.matches;
  const spModes = document.getElementById('sp-modes')!;
  const params = new URLSearchParams(location.search);
  const requestedPage = Number(params.get('page'));
  let resultPage = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  let resultContext: string | null = null;
  const expandedExcerpts = new Set<string>();
  let pageChips: Chip[] = [
    ...(params.get('in') || '').split(',').filter(Boolean).map(
      (s): Chip => ({ kind: 'scope', value: s })
    ),
    ...(params.get('tags') || '').split(',').filter(Boolean).map(
      (t): Chip => ({ kind: 'tag', value: t })
    ),
  ];
  const groupedByMode: Record<SearchMode, boolean> = { smart: true, grep: false };
  const usingGroupedView = () => narrowSearch.matches || groupedByMode[searchMode];
  const urlMode = params.get('mode');
  if (urlMode === 'pattern' || urlMode === 'grep' || urlMode === 'standard') {
    for (const option of Object.keys(grepOpts) as (keyof typeof grepOpts)[]) {
      grepOpts[option] = params.get(option) === '1';
    }
    setMode('grep');
  } else if (urlMode === 'smart' || urlMode === 'keyword' || urlMode === 'semantic' || urlMode === 'vector') {
    setMode('smart');
  }
  const requestedView = params.get('view');
  if (requestedView === 'grouped' || requestedView === 'flat') {
    groupedByMode[searchMode] = requestedView === 'grouped';
  }
  spInput.value = params.get('q') || '';
  let sortOrder = findSortOrder(params.get('sort'));
  const sortResults = <T>(rows: T[], entryOf: (row: T) => Entry): T[] => {
    const grouped = usingGroupedView();
    return sortRows(rows, sortOrder, (row) => {
      const entry = entryOf(row);
      return {
        title: entry.t,
        heading: grouped ? null : entry.h,
        date: entry.d,
        length: grouped ? entry.w : entry.l ?? (entry.o.match(/\S+/g)?.length ?? 0),
      };
    });
  };

  const tokenAtCaret = () => {
    const caret = spInput.selectionStart;
    if (caret === null || spInput.selectionEnd !== caret) return null;
    const value = spInput.value;
    const prefix = pendingToken(value.slice(0, caret));
    if (!prefix) return null;
    const start = caret - prefix.length;
    const end = caret + (value.slice(caret).match(/^\S*/)?.[0].length ?? 0);
    return { prefix, start, end };
  };

  const matchingFilters = (prefix: string) => filterSuggestions(prefix)
    .map(({ chip }) => chip)
    .filter(({ kind }) => kind !== 'external');

  const facetButtons = () => [...spFacets.querySelectorAll<HTMLButtonElement>('.sp-facet.prefix-match')];
  const facetLabel = (button: HTMLButtonElement) => (button.dataset.kind === 'scope' ? '@' : '#') + button.dataset.value;
  let facetCursor: string | undefined;
  spInput.setAttribute('aria-controls', spFacets.id);

  const markFacetCursor = (button?: HTMLButtonElement) => {
    const previous = spFacets.querySelector('.filter-cursor');
    previous?.classList.remove('filter-cursor');
    if (inlineFilters) previous?.setAttribute('aria-selected', 'false');
    facetCursor = button ? facetLabel(button) : undefined;
    if (button) {
      button.classList.add('filter-cursor');
      if (inlineFilters) button.setAttribute('aria-selected', 'true');
      spInput.setAttribute('aria-activedescendant', button.id);
    } else {
      spInput.removeAttribute('aria-activedescendant');
    }
  };

  const chosenFilter = (prefix: string) => {
    const matches = matchingFilters(prefix);
    const preferred = facetCursor ?? prefix.toLowerCase();
    return matches.find((chip) => chipLabel(chip) === preferred) ?? matches[0];
  };

  const removeToken = ({ start, end }: NonNullable<ReturnType<typeof tokenAtCaret>>) => {
    const before = spInput.value.slice(0, start);
    spInput.value = before + spInput.value.slice(end).trimStart();
    spInput.setSelectionRange(before.length, before.length);
  };

  // Use the full roster so filtering to a shorter subset cannot make the rail jump.
  const measureFilterLabels = () => {
    const allLabels = new Set([
      ...INTERNAL_SCOPES,
      ...knownTags().map((tag) => '#' + tag),
    ]);
    const selected = new Set(pageChips.map((chip) => chip.kind === 'tag' ? '#' + chip.value : chip.value));
    for (const label of selected) allLabels.add(label);
    measureRow.querySelector('.sp-measure-labels')!.innerHTML = [...allLabels]
      .map((label) => `<span${selected.has(label) ? ' class="active"' : ''}>${esc(label)}</span>`).join('');
    let largest = 0;
    if (indexFacets) {
      for (const counts of [indexFacets.docsBySection, indexFacets.docsByTag]) {
        for (const pages of counts.values()) largest = Math.max(largest, pages.size);
      }
    }
    measureCount.querySelector('[data-largest-count]')!.textContent = String(largest);
  };
  const paintChips = () => {
    spChips.innerHTML = pageChips.map(chipHTML).join('');
    measureFilterLabels();
  };

  const syncUrl = (text: string) => {
    const url = new URL(location.href);
    const p = url.searchParams;
    for (const key of ['q', 'in', 'tags', 'sort', 'view', 'page']) p.delete(key);
    if (text.trim()) p.set('q', text);
    const sc = pageChips.filter((c) => c.kind === 'scope').map((c) => c.value);
    const tg = pageChips.filter((c) => c.kind === 'tag').map((c) => c.value);
    if (sc.length) p.set('in', sc.join(','));
    if (tg.length) p.set('tags', tg.join(','));
    if (sortOrder) p.set('sort', sortOrder.key);
    const grouped = usingGroupedView();
    if (grouped !== (searchMode === 'smart')) p.set('view', grouped ? 'grouped' : 'flat');
    if (resultPage > 1) p.set('page', String(resultPage));
    writeSearchMode(p);
    if (url.href !== location.href) history.replaceState(null, '', url);
  };

  // Keep current result counts and retain the filter roster while a prefix is typed.
  let facetResults: { entry: Entry }[] = [];
  let filterPrefix = '';
  let dismissedPrefix = '';
  let suggestionKey: string | undefined;

  const paintFacets = (results = facetResults) => {
    facetResults = results;
    const focused = facetList.contains(document.activeElement)
      ? (document.activeElement as HTMLButtonElement).dataset
      : null;
    const { docsBySection, docsByTag } = collectFacetPages(results.map(({ entry }) => entry));
    const token = tokenAtCaret();
    const matches = token ? matchingFilters(token.prefix) : [];
    const matchingLabels = new Set(matches.map(chipLabel));
    const nextPrefix = token && matchingLabels.size ? token.prefix : '';
    if (filterPrefix !== nextPrefix) dismissedPrefix = '';
    filterPrefix = nextPrefix;
    const editingPrefix = token && token.prefix !== dismissedPrefix ? token.prefix[0] : '';
    root.toggleAttribute('data-section-active', editingPrefix === '@' || pageChips.some((chip) => chip.kind === 'scope'));
    root.toggleAttribute('data-tag-active', editingPrefix === '#' || pageChips.some((chip) => chip.kind === 'tag'));
    const candidate = token && document.activeElement === spInput ? chosenFilter(token.prefix) : undefined;
    if (inlineFilters) {
      const show = Boolean(candidate && filterPrefix !== dismissedPrefix);
      const suggestions = show ? matches : [];
      const key = JSON.stringify(suggestions);
      // A later ranking pass can update counts while a finger is on a suggestion.
      if (key !== suggestionKey) {
        suggestionKey = key;
        facetList.innerHTML = suggestions.map((chip) =>
          `<button class="sp-facet prefix-match" type="button" role="option" tabindex="-1" aria-selected="false"
          id="sp-facet-${chip.kind}-${esc(encodeURIComponent(chip.value))}" data-kind="${chip.kind}" data-value="${esc(chip.value)}">
          <span>${esc(chipLabel(chip))}</span><span class="item-count"></span></button>`
        ).join('');
      }
      for (const button of facetButtons()) {
        const { kind, value } = button.dataset;
        const pages = (kind === 'scope' ? docsBySection : docsByTag).get(value!)?.size ?? 0;
        const count = button.querySelector<HTMLElement>('.item-count')!;
        if (count.dataset.pages !== String(pages)) {
          count.dataset.pages = String(pages);
          count.innerHTML = `${pages} ${pageUnitHTML(pages)}`;
        }
      }
      spFacets.hidden = !show;
      spInput.setAttribute('aria-expanded', String(show));
    } else {
      suggestionKey = undefined;
      if (token) {
        for (const section of INTERNAL_SCOPES) {
          if (!docsBySection.has(section)) docsBySection.set(section, new Set());
        }
        for (const tag of knownTags()) {
          if (!docsByTag.has(tag)) docsByTag.set(tag, new Set());
        }
      }
      const has = (kind: Chip['kind'], value: string) =>
        pageChips.some((c) => c.kind === kind && c.value === value);
      // Keep applied filters removable even when the query returns no pages.
      for (const chip of pageChips) {
        const counts = chip.kind === 'scope' ? docsBySection : docsByTag;
        if (!counts.has(chip.value)) counts.set(chip.value, new Set());
      }
      const row = (kind: 'scope' | 'tag', value: string, count: number) => {
        const selected = has(kind, value);
        const highlighted = matchingLabels.has(chipLabel({ kind, value }));
        const countHTML = count || selected ? pageCountHTML(count) : '';
        return `<button type="button" class="sp-facet${selected ? ' active' : ''}${highlighted ? ' prefix-match' : ''}" aria-pressed="${selected}"
          id="sp-facet-${kind}-${esc(encodeURIComponent(value))}" data-kind="${kind}" data-value="${esc(value)}">
          <span>${kind === 'tag' ? '#' : ''}${esc(value)}</span>${countHTML}</button>`;
      };
      const secRows = [...docsBySection.entries()]
        .sort((a, b) => b[1].size - a[1].size)
        .map(([s, d]) => row('scope', s, d.size))
        .join('');
      const tagRows = [...docsByTag.entries()]
        .sort((a, b) => b[1].size - a[1].size)
        .map(([t, d]) => row('tag', t, d.size))
        .join('');
      const heading = (label: string, kind: 'scope' | 'tag', facets: Map<string, Set<string>>) =>
        `<p class="count-heading"><button type="button" class="sp-facet-label" data-filter-prefix="${kind === 'scope' ? '@' : '#'}"
          aria-label="Filter by ${kind === 'scope' ? 'section' : 'tag'}">${label}</button>${[...facets].some(([value, pages]) => pages.size || has(kind, value))
          ? pageCountHeading('Matching pages')
          : ''}</p>`;
      facetList.innerHTML =
        (secRows ? `<div class="sp-facet-group" data-facet-group="scope" role="group" aria-label="Sections">${heading('Section', 'scope', docsBySection)}${secRows}</div>` : '') +
        (tagRows ? `<div class="sp-facet-group" data-facet-group="tag" role="group" aria-label="Tags">${heading('Tags', 'tag', docsByTag)}${tagRows}</div>` : '');
      spFacets.hidden = !secRows && !tagRows;
      if (focused) {
        const next = Array.from(spFacets.querySelectorAll<HTMLButtonElement>('button'))
          .find((button) => focused.filterPrefix
            ? button.dataset.filterPrefix === focused.filterPrefix
            : button.dataset.kind === focused.kind && button.dataset.value === focused.value);
        if (next?.getClientRects().length) next.focus({ preventScroll: true });
        else spInput.focus({ preventScroll: true });
      }
    }
    markFacetCursor(candidate
      ? facetButtons().find((button) => facetLabel(button) === chipLabel(candidate))
      : undefined);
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
    if (!ex.length) return [`<span class="sp-line">${esc(o.slice(0, 160))}…</span>`];
    return ex.map((f) => `<span class="sp-line">${markMatches(f, regexes)}</span>`);
  };

  const resultRow = (rowIndex: number, entry: Entry, href: string, snippets: string[], indicators: string, heading = entry.h) => {
    const [preview, ...more] = snippets;
    const excerptsId = `sp-excerpts-${rowIndex}`;
    const moreLabel = `${more.length} more excerpt${more.length === 1 ? '' : 's'}`;
    const expanded = expandedExcerpts.has(href);
    return `
    <li class="sp-item">
      <a class="sp-item-link" href="${esc(href)}">
        <span class="sp-item-text">
          <span class="kbar-title">${resultTitle(entry, heading)}</span>
          ${preview}
          ${more.length ? `<span class="sp-more-excerpts" id="${excerptsId}">${more.join('')}</span>` : ''}
        </span>
        ${resultMeta(entry, indicators)}
      </a>
      ${more.length ? `<button type="button" class="sp-excerpt-toggle sp-disclosure"
        aria-expanded="${expanded}" aria-controls="${excerptsId}" data-more-label="${moreLabel}">${expanded ? 'Fewer excerpts' : moreLabel}</button>` : ''}
    </li>`;
  };

  let pageResultsMessage: SearchMessage | null = null;
  const paintPageMessage = () => {
    setSearchMessage(spMessage, pageResultsMessage ?? modelProgressMessage());
  };
  const showResultsMessage = (message: SearchMessage | null) => {
    pageResultsMessage = message;
    paintPageMessage();
  };
  const clearResults = (message: SearchMessage | null) => {
    showResultsMessage(message);
    countValue.textContent = '';
    countMeasure.textContent = '';
    spResults.innerHTML = '';
    spPagination.hidden = true;
  };

  let paginationHTML = '';
  const paintPagination = (total: number) => {
    spPagination.hidden = total <= 1;
    if (spPagination.hidden) return;
    const numbers = resultPageNumbers(resultPage, total);
    const html = numbers.map((page, i) => {
      const gap = i > 0 && page - numbers[i - 1] > 1 ? '<span aria-hidden="true">…</span>' : '';
      const label = page === 1 ? 'First result page' : page === total ? 'Last result page' : `Result page ${page}`;
      return `${gap}<button type="button" class="kbar-mode" data-page="${page}" aria-label="${label}"${page === resultPage ? ' aria-current="page"' : ''}>${page}</button>`;
    }).join('');
    if (html !== paginationHTML) {
      spPagination.innerHTML = html;
      paginationHTML = html;
    }
  };

  const resultSlice = <T>(rows: T[], unit: 'page' | 'result', flatTotal = rows.length): T[] => {
    const total = rows.length;
    const pageCount = Math.max(1, Math.ceil(total / RESULTS_PER_PAGE));
    if (resultPage > pageCount) {
      resultPage = pageCount;
      syncUrl(spInput.value);
    }
    const start = (resultPage - 1) * RESULTS_PER_PAGE;
    const end = Math.min(total, start + RESULTS_PER_PAGE);
    const range = start + 1 === end ? String(end) : `${start + 1}–${end}`;
    const count = pageCount > 1 ? `<span class="sp-status-range">${range} <span class="sp-status-total">/ ${total}</span></span>` : String(total);
    const unitLabel = `${unit}${total === 1 ? '' : 's'}`;
    const unitHTML = unit === 'page' ? pageUnitHTML(total) : unitLabel;
    const countHTML = `${count} ${unitHTML}`;
    countValue.innerHTML = countHTML;
    if (narrowSearch.matches) {
      // Measure the toolbar wording even when the footer spells the unit out.
      countMeasure.innerHTML = countHTML;
    } else {
      // Use the widest real Flat count so switching views keeps the buttons steady.
      const lastRangeEnd = flatTotal % RESULTS_PER_PAGE === 1 ? flatTotal - 1 : flatTotal;
      const lastRangeStart = Math.floor((lastRangeEnd - 1) / RESULTS_PER_PAGE) * RESULTS_PER_PAGE + 1;
      countMeasure.textContent = flatTotal > RESULTS_PER_PAGE
        ? `${lastRangeStart}–${lastRangeEnd} / ${flatTotal} results`
        : `${flatTotal} result${flatTotal === 1 ? '' : 's'}`;
    }
    paintPagination(pageCount);
    return rows.slice(start, end);
  };

  const paint = () => {
    if (!index) {
      clearResults(indexMessage());
      return;
    }
    const typed = spInput.value;
    const pending = tokenAtCaret();
    // As in the palette, a recognized filter in progress is separate from query text.
    const completingFilter = pending !== null &&
      (matchingFilters(pending.prefix).length > 0 || pending.prefix.length === 1);
    const text = completingFilter
      ? (typed.slice(0, pending.start) + typed.slice(pending.end)).trim()
      : typed.trim();
    const scopes = pageChips.filter((c) => c.kind === 'scope').map((c) => c.value);
    const tags = pageChips.filter((c) => c.kind === 'tag').map((c) => c.value);
    const grouped = usingGroupedView();
    const context = JSON.stringify([text, scopes, tags, searchMode, grouped, sortOrder?.key,
      searchMode === 'grep' ? grepOpts : null]);
    if (resultContext !== null && resultContext !== context) {
      resultPage = 1;
      expandedExcerpts.clear();
    }
    resultContext = context;
    for (const button of viewButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.view === (grouped ? 'grouped' : 'flat')));
    }
    syncUrl(typed);

    // ── grep mode: literal/regex matching over the original text ──
    if (searchMode === 'grep') {
      if (!text) {
        clearResults(null);
        paintFacets(filteredPool().map((entry) => ({ entry })));
        return;
      }
      const re = buildGrepRegex(text);
      if (!re) {
        clearResults(INVALID_REGEX);
        paintFacets([]);
        return;
      }
      const hits = patternHits(filteredPool(), re);
      paintFacets(hits);
      if (hits.length === 0) {
        clearResults(completingFilter ? null : noResults(text));
        return;
      }
      showResultsMessage(null);
      let rows = hits;
      if (grouped) {
        const pages = new Map<string, { entry: Entry; count: number }>();
        for (const { entry, count } of hits) {
          const url = entry.u.split('#')[0];
          const page = pages.get(url);
          // Hits are ranked by count, so the first passage is the best excerpt.
          if (page) page.count += count;
          else pages.set(url, { entry, count });
        }
        rows = [...pages.values()].sort((a, b) => b.count - a.count);
      }
      const shown = resultSlice(sortResults(rows, ({ entry }) => entry), grouped ? 'page' : 'result', hits.length);
      spResults.innerHTML = shown
        .map(
          ({ entry, count }, rowIndex) => resultRow(
            rowIndex, entry,
            entry.u,
            excerptHTML(patternText(entry), [re], 4),
            `<span class="sp-count">${formatMatchCount(count)}</span>`,
            grouped ? null : entry.h
          )
        )
        .join('');
      return;
    }

    // ── smart / keyword modes ──
    const results = smartResults('page', text, scopes, tags, index.entries.length)
      .filter((r) => r.conf === null || r.conf > 0.01);
    const qTerms = terms(text);
    const regexes = termRegexes(qTerms);
    const message = semanticMessage(results, text);
    if (message?.kind === 'empty' || message?.kind === 'loading') {
      paintFacets([]);
      clearResults(completingFilter && message.kind === 'empty' ? null : message);
      return;
    }
    paintFacets(text ? results : filteredPool().map((entry) => ({ entry })));
    showResultsMessage(completingFilter && message?.kind === 'weak' ? null : message);

    const snippet = (entry: Entry) =>
      text ? excerptHTML(entry.o, regexes, 2) : [`<span class="sp-line">${esc(entry.s)}…</span>`];

    if (!grouped) {
      const shown = resultSlice(sortResults(results, ({ entry }) => entry), 'result');
      spResults.innerHTML = resultShares(shown, ({ conf }) => conf, false).map(({ row: { entry }, pct }, rowIndex) =>
        resultRow(rowIndex, entry, entry.u, snippet(entry), matchIndicator(pct))
      ).join('');
      return;
    }
    const groups = new Map<string, Result>();
    results.forEach((r) => {
      const doc = r.entry.u.split('#')[0];
      if (!groups.has(doc)) groups.set(doc, r);
    });
    // The first matching section is already the best-ranked one for its article.
    const shown = resultSlice(sortResults([...groups], ([, result]) => result.entry), 'page', results.length);
    spResults.innerHTML = resultShares(shown, ([, result]) => result.conf, false)
      .map(
        ({ row: [doc, { entry }], pct }, rowIndex) => resultRow(
          rowIndex, entry,
          text ? entry.u : doc,
          snippet(entry),
          matchIndicator(pct),
          null
        )
      )
      .join('');
  };

  let debounce: ReturnType<typeof setTimeout>;
  spResults.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('.sp-excerpt-toggle');
    if (!button) return;
    const expand = button.getAttribute('aria-expanded') === 'false';
    const href = button.parentElement!.querySelector('a')!.getAttribute('href')!;
    if (expand) expandedExcerpts.add(href);
    else expandedExcerpts.delete(href);
    button.setAttribute('aria-expanded', String(expand));
    button.textContent = expand ? 'Fewer excerpts' : button.dataset.moreLabel!;
  });
  spPagination.addEventListener('click', (e) => {
    const button = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-page]');
    if (!button || button.getAttribute('aria-current') === 'page') return;
    resultPage = Number(button.dataset.page);
    paint();
    spResults.querySelector<HTMLAnchorElement>('a')?.focus({ preventScroll: true });
    spResultsBar.scrollIntoView({ block: 'start' });
  });
  spChips.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('[data-chip]') as HTMLElement | null;
    if (btn) {
      pageChips.splice(Number(btn.dataset.chip), 1);
      paintChips();
      paint();
      spInput.focus();
    }
  });
  root.addEventListener('mousedown', (event) => {
    if (inlineFilters && !spFacets.hidden && (event.target as HTMLElement).closest('a,button')) {
      // Collapsing the inline list on mouse-down would move the click target.
      event.preventDefault();
    }
  });
  root.addEventListener('click', (event) => {
    const control = (event.target as HTMLElement).closest<HTMLElement>('a,button');
    if (inlineFilters && !spFacets.hidden && control && !control.matches('[role="option"],[data-filter-prefix]')) {
      control.focus({ preventScroll: true });
    }
  });
  spFacets.addEventListener('pointermove', (e) => {
    if (document.activeElement !== spInput) return;
    const button = (e.target as HTMLElement).closest<HTMLButtonElement>('.sp-facet.prefix-match');
    if (button && facetLabel(button) !== facetCursor) markFacetCursor(button);
  });
  spFacets.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('.sp-facet') as HTMLElement | null;
    if (!btn) return;
    const kind = btn.dataset.kind as 'scope' | 'tag';
    const value = btn.dataset.value!;
    const token = tokenAtCaret();
    if (inlineFilters) {
      commitFilter(token, { kind, value });
      return;
    }
    if (btn.classList.contains('prefix-match') && token) removeToken(token);
    const at = pageChips.findIndex((c) => c.kind === kind && c.value === value);
    if (at !== -1) pageChips.splice(at, 1);
    else pageChips.push({ kind, value });
    clearTimeout(debounce);
    paintChips();
    paint();
  });
  for (const button of viewButtons) {
    button.addEventListener('click', () => {
      groupedByMode[searchMode] = button.dataset.view === 'grouped';
      paint();
    });
  }
  wireSortControls(sortControls, sortOrder, (order) => {
    sortOrder = order;
    paint();
  });
  spModes.innerHTML = modeBarHTML();
  const inputRow = document.getElementById('sp-inputrow')!;
  const widePlaceholder = spInput.placeholder;
  wireModeBar(root, paint);

  const commitFilter = (token = tokenAtCaret(), selected?: Chip): boolean => {
    if (!token || (inlineFilters && dismissedPrefix === token.prefix)) return false;
    const chip = selected ?? chosenFilter(token.prefix);
    if (!chip) return false;
    if (!pageChips.some((c) => c.kind === chip.kind && c.value === chip.value)) {
      pageChips.push(chip);
    }
    removeToken(token);
    clearTimeout(debounce);
    paintChips();
    paint();
    return true;
  };

  spInput.addEventListener('click', () => paintFacets());
  spInput.addEventListener('focus', () => {
    dismissedPrefix = '';
    paintFacets();
  });
  spInput.addEventListener('blur', () => {
    markFacetCursor();
    if (inlineFilters) {
      spFacets.hidden = true;
      spInput.setAttribute('aria-expanded', 'false');
    }
  });
  const schedulePageSearch = () => {
    paintFacets();
    clearTimeout(debounce);
    debounce = setTimeout(paint, 120);
  };
  root.addEventListener('click', (event) => {
    const prefix = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-filter-prefix]')?.dataset.filterPrefix;
    if (!prefix) return;
    const token = tokenAtCaret();
    const end = spInput.value.length;
    const gap = !token && /\S$/.test(spInput.value) ? ' ' : '';
    spInput.setRangeText(gap + prefix, token?.start ?? end, token?.end ?? end, 'end');
    facetCursor = undefined;
    dismissedPrefix = '';
    spInput.focus({ preventScroll: true });
    schedulePageSearch();
  });
  wireSearchInput(spInput, () => {
    facetCursor = undefined;
    schedulePageSearch();
  }, (prefix) => {
    const end = spInput.value.length;
    return commitFilter({ prefix, start: end - 1 - prefix.length, end });
  });
  spInput.addEventListener('keyup', (e) => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) schedulePageSearch();
  });
  spInput.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const prefix = tokenAtCaret()?.prefix ?? null;
    if (inlineFilters && prefix && e.key === 'Escape' && !spFacets.hidden) {
      e.preventDefault();
      dismissedPrefix = prefix;
      paintFacets();
      return;
    }
    if (prefix && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      if (inlineFilters && spFacets.hidden) {
        dismissedPrefix = '';
        paintFacets();
      }
      const buttons = facetButtons();
      const chip = chosenFilter(prefix);
      if (buttons.length && chip) {
        const i = buttons.findIndex((button) => facetLabel(button) === chipLabel(chip));
        const step = e.key === 'ArrowDown' ? 1 : -1;
        const next = buttons[i < 0
          ? (step > 0 ? 0 : buttons.length - 1)
          : (i + step + buttons.length) % buttons.length];
        e.preventDefault();
        markFacetCursor(next);
        next.scrollIntoView({ block: 'nearest' });
        return;
      }
    }
    if (e.key === 'Enter') {
      if (commitFilter()) e.preventDefault();
      else {
        clearTimeout(debounce);
        paint();
      }
    } else if (isFilterCompletionKey(e, spInput, prefix)) {
      if (commitFilter()) e.preventDefault();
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

  let layoutKey = '';
  const updateSearchLayout = () => {
    const available = railMeasure.getBoundingClientRect().width;
    const required = measureRow.getBoundingClientRect().width;
    inlineFilters = narrowSearch.matches || required > available;
    if (!inlineFilters) {
      spFacets.style.setProperty('--sp-rail-content-width', `${Math.ceil(required)}px`);
      spFacets.style.setProperty('--facet-count-column', `${measureCount.getBoundingClientRect().width}px`);
    }
    const key = `${narrowSearch.matches}/${inlineFilters}`;
    if (key === layoutKey) return;
    layoutKey = key;
    root.toggleAttribute('data-filter-suggestions', inlineFilters);
    dismissedPrefix = '';
    spInput.placeholder = inlineFilters ? 'Search' : widePlaceholder;
    if (inlineFilters) {
      if (inputRow.nextElementSibling !== spFacets) inputRow.after(spFacets);
      spFacets.setAttribute('role', 'listbox');
      spFacets.setAttribute('aria-label', 'Filter suggestions');
      spInput.setAttribute('role', 'combobox');
      spInput.setAttribute('aria-autocomplete', 'list');
      spInput.setAttribute('aria-expanded', 'false');
    } else {
      const layout = root.querySelector('.sp-layout')!;
      if (spFacets.parentElement !== layout) layout.prepend(spFacets);
      spFacets.removeAttribute('role');
      spFacets.setAttribute('aria-label', 'Filters');
      spInput.removeAttribute('role');
      spInput.removeAttribute('aria-autocomplete');
      spInput.removeAttribute('aria-expanded');
    }
    paint();
  };
  const railObserver = new ResizeObserver(updateSearchLayout);
  railObserver.observe(railMeasure);
  railObserver.observe(measureRow);
  railObserver.observe(measureCount);
  const countObserver = new ResizeObserver(() => {
    const available = spResultsBar.getBoundingClientRect().width;
    if (!available || !countValue.textContent) return;
    const viewWidth = spView.getBoundingClientRect().width;
    const gap = parseFloat(getComputedStyle(spResultsBar).columnGap);
    const measuredWidth = countMeasure.getBoundingClientRect().width;
    const countWidth = narrowSearch.matches ? measuredWidth : Math.max(spStatus.getBoundingClientRect().width, measuredWidth);
    const required = viewWidth + spOrders.getBoundingClientRect().width + countWidth + gap * (viewWidth ? 2 : 1);
    if (required <= available && spStatus.parentElement !== spResultsBar) {
      spView.before(spStatus);
    } else if (required > available && spStatus.parentElement !== spResultsFooter) {
      spPagination.before(spStatus);
    }
  });
  for (const element of [spResultsBar, spView, spOrders, spStatus, countMeasure]) countObserver.observe(element);
  narrowSearch.addEventListener('change', updateSearchLayout);
  paintChips();
  pageRepaint = paint;
  pageMessageRepaint = paintPageMessage;
  updateSearchLayout();
  void loadIndex().then(() => {
    measureFilterLabels();
    paint();
  });
  if (!compactSearchUI.matches) spInput.focus({ preventScroll: true });
}
initSearchPage();

// Warm-up is lazy for real: wait a minimum delay AFTER load, then wait
// for browser idle (requestIdleCallback's timeout is a deadline, not a
// delay — without the outer timer the fetch would start ~immediately).
// Only the small index warms up — the 7.7MB model is never downloaded
// preemptively anymore; it exists solely as the cloud-rerank fallback.
const lazily = (fn: () => void, minDelay: number) =>
  setTimeout(
    () =>
      'requestIdleCallback' in window
        ? (window as any).requestIdleCallback(fn, { timeout: 4000 })
        : fn(),
    minDelay
  );
lazily(() => loadIndex(), 2000);
