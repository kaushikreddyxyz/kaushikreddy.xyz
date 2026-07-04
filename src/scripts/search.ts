// Cmd/Ctrl+K (or "/") search palette.
//
// Retrieval is two-stage: a Model2Vec semantic pass over every chunk
// (static embeddings, sub-ms) retrieves candidates, then a rerank stage
// combines BM25-with-IDF, exact-phrase and title boosts over the top
// candidates. Lexical BM25 is available the moment the small index
// arrives; the ~7.7MB int8 model lazy-loads in the background and
// upgrades results in place (progress bar while it downloads).
//
// Query language: plain text, stackable with
//   #tag                       filter by tag
//   @blog @notes @research …   scope to a section
//   @x @gh @lw @hf @scholar    search my presence elsewhere (opens site)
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

let index: { dims: number; entries: Entry[] } | null = null;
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

// ── query language ──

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

interface Parsed {
  scopes: string[];
  tags: string[];
  external: string | null;
  text: string;
  pendingToken: string | null; // trailing "@..." / "#..." being typed
}

function parseQuery(raw: string): Parsed {
  const endsWithSpace = /\s$/.test(raw);
  const tokens = raw.trim().split(/\s+/).filter(Boolean);
  const scopes: string[] = [];
  const tags: string[] = [];
  const textParts: string[] = [];
  let external: string | null = null;
  let pendingToken: string | null = null;

  tokens.forEach((tok, i) => {
    const isLast = i === tokens.length - 1;
    if (tok.startsWith('@')) {
      const key = tok.slice(1).toLowerCase();
      if (INTERNAL_SCOPES.includes(key)) scopes.push(key);
      else if (EXTERNAL[key]) external = key;
      else if (isLast && !endsWithSpace) pendingToken = tok;
      else textParts.push(tok.slice(1));
    } else if (tok.startsWith('#')) {
      const tag = tok.slice(1).toLowerCase();
      if (isLast && !endsWithSpace) pendingToken = tok;
      else if (tag) tags.push(tag);
    } else {
      textParts.push(tok);
    }
  });
  return { scopes, tags, external, text: textParts.join(' '), pendingToken };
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

function tf(entry: Entry, term: string): number {
  let hits = 0;
  let at = -1;
  while (hits < 8 && (at = entry.x.indexOf(term, at + 1)) !== -1) hits++;
  return hits;
}

function bm25(entries: Entry[], qTerms: string[]): number[] {
  const N = entries.length;
  const idf = qTerms.map((term) => {
    const df = entries.reduce((n, e) => n + (e.x.includes(term) ? 1 : 0), 0);
    return Math.log(1 + (N - df + 0.5) / (df + 0.5));
  });
  return entries.map((e) => {
    let s = 0;
    for (let i = 0; i < qTerms.length; i++) {
      const f = tf(e, qTerms[i]);
      s += idf[i] * (f / (f + 1.2));
    }
    return s;
  });
}

interface Result {
  entry: Entry;
  score: number;
  conf: number | null;
}

function runSearch(text: string, scopes: string[], tags: string[]): Result[] {
  if (!index) return [];
  let pool = index.entries;
  if (scopes.length) pool = pool.filter((e) => scopes.includes(sectionOf(e)));
  if (tags.length) pool = pool.filter((e) => tags.every((t) => (e.g || []).includes(t)));
  if (pool.length === 0) return [];
  if (!text) {
    // filters only: list the filtered set (page intros first)
    const seen = new Set<string>();
    return pool
      .filter((e) => {
        const key = `${e.t}::${e.h || ''}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 5)
      .map((e) => ({ entry: e, score: 1, conf: null }));
  }

  const qTerms = terms(text);
  const lex = bm25(pool, qTerms);
  const maxLex = Math.max(...lex, 1e-6);

  let ranked: { e: Entry; score: number }[];
  if (model && modelState === 'ready') {
    const qv = embed(model, text);
    const sem = pool.map((e) => {
      const v = decodeVec(e);
      let dot = 0;
      for (let d = 0; d < index!.dims; d++) dot += qv[d] * v[d];
      return dot / 127;
    });
    const maxSem = Math.max(...sem, 1e-6);
    // Stage 1: retrieve top candidates by semantic similarity.
    const order = pool.map((_, i) => i).sort((a, b) => sem[b] - sem[a]).slice(0, 20);
    // Stage 2: rerank candidates with BM25 + phrase + title boosts.
    const phrase = text.trim().toLowerCase();
    ranked = order.map((i) => {
      const e = pool[i];
      let s = 0.62 * Math.max(0, sem[i] / maxSem) + 0.28 * (lex[i] / maxLex);
      if (qTerms.length >= 2 && e.x.includes(phrase)) s += 0.1;
      if (qTerms.some((t) => e.t.toLowerCase().includes(t))) s += 0.06;
      return { e, score: s };
    });
  } else {
    ranked = pool.map((e, i) => ({ e, score: lex[i] / maxLex })).filter((r) => r.score > 0);
  }

  ranked.sort((a, b) => b.score - a.score);
  const maxScore = ranked.length ? ranked[0].score : 1;
  const seen = new Set<string>();
  const out: Result[] = [];
  for (const r of ranked) {
    const key = `${r.e.t}::${r.e.h || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      entry: r.e,
      score: r.score,
      conf: model && modelState === 'ready' ? r.score / maxScore : null,
    });
    if (out.length === 5) break;
  }
  return out;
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
  | { kind: 'complete'; completion: string };

let overlay: HTMLDivElement | null = null;
let input: HTMLInputElement;
let list: HTMLUListElement;
let statusEl: HTMLDivElement;
let progressEl: HTMLDivElement;
let chipsEl: HTMLDivElement;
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

function ring(conf: number): string {
  const pct = Math.round(conf * 100);
  const r = 11;
  const C = 2 * Math.PI * r;
  // Mirror + rotate so the arc starts at 12 o'clock and fills
  // counterclockwise.
  return `<span class="kbar-conf" title="relative confidence ${pct}%">
    <svg viewBox="0 0 26 26" aria-label="confidence ${pct}%">
      <circle class="ring-bg" cx="13" cy="13" r="${r}"></circle>
      <circle class="ring-fg" cx="13" cy="13" r="${r}"
        stroke-dasharray="${((pct / 100) * C).toFixed(2)} ${C.toFixed(2)}"
        transform="rotate(-90 13 13) translate(26 0) scale(-1 1)"></circle>
      <text class="ring-num" x="13" y="16" text-anchor="middle">${pct}</text>
    </svg>
  </span>`;
}

function buildUI(): void {
  if (overlay) return;
  overlay = document.createElement('div');
  overlay.className = 'kbar-overlay';
  overlay.innerHTML = `
    <div class="kbar" role="dialog" aria-modal="true" aria-label="Search">
      <div class="kbar-progress"><span></span></div>
      <input class="kbar-input" type="text" autocomplete="off" spellcheck="false"
             placeholder="Search — try #tag, @notes, or @gh…" aria-label="Search" />
      <div class="kbar-chips"></div>
      <div class="kbar-status" aria-live="polite"></div>
      <ul class="kbar-results" role="listbox"></ul>
      <div class="kbar-hints"><span>↑↓ navigate</span><span>↵ open</span><span>esc close</span><span>@ scope</span><span># tag</span></div>
    </div>`;
  document.body.appendChild(overlay);
  input = overlay.querySelector('.kbar-input')!;
  list = overlay.querySelector('.kbar-results')!;
  statusEl = overlay.querySelector('.kbar-status')!;
  progressEl = overlay.querySelector('.kbar-progress')!;
  chipsEl = overlay.querySelector('.kbar-chips')!;

  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) closePalette();
  });
  let deb: ReturnType<typeof setTimeout>;
  input.addEventListener('input', () => {
    progressEl.classList.add('busy');
    clearTimeout(deb);
    deb = setTimeout(render, 90);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = list.children.length;
      if (n) {
        active = (active + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
        paintActive();
      }
    } else if (e.key === 'Enter' && current[active]) {
      activateRow(current[active], e.metaKey || e.ctrlKey);
    } else if (e.key === 'Tab' && current[active]?.kind === 'complete') {
      e.preventDefault();
      activateRow(current[active], false);
    }
  });
}

function activateRow(row: Row, newTab: boolean): void {
  if (row.kind === 'complete') {
    const parts = input.value.split(/\s+/);
    parts[parts.length - 1] = row.completion;
    input.value = parts.join(' ') + ' ';
    input.focus();
    render();
    return;
  }
  if (row.kind === 'external') {
    window.open(row.url, '_blank', 'noopener');
    closePalette();
    return;
  }
  // internal navigation: remember target so the destination flashes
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

function statusText(): string {
  if (modelState === 'ready') return 'Semantic search';
  if (modelState === 'loading')
    return `Keyword search — semantic model loading ${Math.round(modelProgress * 100)}%`;
  if (modelState === 'failed') return 'Keyword search';
  return 'Keyword search — semantic model queued';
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
    if (modelState === 'ready' && input.value.trim()) render();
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
  const parsed = parseQuery(raw);
  active = 0;
  const rows: Row[] = [];
  const html: string[] = [];

  chipsEl.innerHTML = [
    ...parsed.scopes.map((s) => `<span class="kbar-chip">@${esc(s)}</span>`),
    ...parsed.tags.map((t) => `<span class="kbar-chip">#${esc(t)}</span>`),
    ...(parsed.external ? [`<span class="kbar-chip">@${esc(parsed.external)} ↗</span>`] : []),
  ].join('');

  // completion suggestions while typing @… or #…
  if (parsed.pendingToken) {
    const pen = parsed.pendingToken;
    if (pen.startsWith('@')) {
      const part = pen.slice(1).toLowerCase();
      const cands = [
        ...INTERNAL_SCOPES.map((s) => ({ c: `@${s}`, d: `Search ${s} only` })),
        ...Object.entries(EXTERNAL).map(([k, v]) => ({ c: `@${k}`, d: `Search my ${v.name}` })),
      ].filter((x) => x.c.slice(1).startsWith(part));
      cands.slice(0, 7).forEach((x, i) => {
        rows.push({ kind: 'complete', completion: x.c });
        html.push(rowHTML(i, `<span class="kbar-cmd">${esc(x.c)}</span>`, esc(x.d), '<span class="kbar-kind">tab</span>'));
      });
    } else {
      const part = pen.slice(1).toLowerCase();
      knownTags()
        .filter((t) => t.startsWith(part))
        .slice(0, 7)
        .forEach((t, i) => {
          rows.push({ kind: 'complete', completion: `#${t}` });
          html.push(rowHTML(i, `<span class="kbar-cmd">#${esc(t)}</span>`, 'Filter by tag', '<span class="kbar-kind">tab</span>'));
        });
    }
  }

  // external command action
  if (parsed.external && !parsed.pendingToken) {
    const ext = EXTERNAL[parsed.external];
    const url = parsed.text ? ext.search(parsed.text) : ext.profile;
    rows.push({ kind: 'external', url });
    html.push(
      rowHTML(
        rows.length - 1,
        `${parsed.text ? `Search ${esc(ext.name)} for “${esc(parsed.text)}”` : `Open my ${esc(ext.name)}`}`,
        esc(url),
        '<span class="kbar-kind">↗</span>'
      )
    );
  }

  const noQueryAtAll = !raw.trim();
  if (noQueryAtAll) {
    QUICK.forEach((r) => {
      rows.push({ kind: 'nav', u: r.u });
      html.push(rowHTML(rows.length - 1, esc(r.t), esc(r.s), '<span class="kbar-kind">page</span>'));
    });
  } else if (!parsed.pendingToken && (parsed.text || parsed.scopes.length || parsed.tags.length)) {
    if (!index) {
      html.push('<li class="kbar-empty">Loading index…</li>');
      loadIndex().then(() => open && render());
    } else {
      const results = runSearch(parsed.text, parsed.scopes, parsed.tags);
      const qTerms = terms(parsed.text);
      if (results.length === 0 && rows.length === 0) {
        html.push(`<li class="kbar-empty">No matches for “${esc(raw.trim())}”.</li>`);
      }
      results.forEach((r) => {
        rows.push({ kind: 'nav', u: r.entry.u });
        html.push(
          rowHTML(
            rows.length - 1,
            esc(r.entry.t),
            boldTerms(r.entry.s, qTerms),
            r.conf !== null ? ring(r.conf) : '',
            r.entry.h ? `<span class="kbar-crumb"> › ${esc(r.entry.h)}</span>` : ''
          )
        );
      });
    }
  }

  current = rows;
  list.innerHTML = html.join('');
  statusEl.textContent = statusText();
  progressEl.classList.remove('busy');
  Array.from(list.children).forEach((li, i) => {
    li.addEventListener('mouseenter', () => {
      active = i;
      paintActive();
    });
    li.addEventListener('mousedown', (e) => e.preventDefault());
    li.addEventListener('click', () => current[i] && activateRow(current[i], false));
  });
  paintActive();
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
  const pending = sessionStorage.getItem('kbar-flash');
  if (pending) {
    const [path] = pending.split('#');
    if (path === location.pathname) {
      sessionStorage.removeItem('kbar-flash');
      setTimeout(() => flashTarget(pending), 150);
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

// Lazy warm-up: fetch the small index soon after landing; start the model
// download only once the browser is idle so it never competes with page
// load. Respect Data Saver: then the model only downloads on palette open.
const idle = (fn: () => void, timeout: number) =>
  'requestIdleCallback' in window
    ? (window as any).requestIdleCallback(fn, { timeout })
    : setTimeout(fn, timeout);
idle(() => loadIndex(), 2500);
const saveData = (navigator as any).connection?.saveData === true;
if (!saveData) idle(() => loadModel(), 6000);
