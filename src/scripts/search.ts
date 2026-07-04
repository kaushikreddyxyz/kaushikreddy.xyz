// Cmd/Ctrl+K (or "/") search palette. Lexical search is available as soon
// as the tiny index arrives; the Model2Vec semantic model (~7.7MB int8)
// lazy-loads in the background and upgrades results when ready. While the
// model is loading the palette shows keyword results plus a progress bar.
import { embed, parseModelBin } from '../lib/m2v.js';

interface Entry {
  t: string;
  h: string | null;
  u: string;
  s: string;
  x: string;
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
let modelProgress = 0; // 0..1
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
    const metaRes = await fetch('/search/vocab.json');
    const meta = await metaRes.json();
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

// ── scoring ──

function lexScore(entry: Entry, terms: string[]): number {
  let score = 0;
  const title = entry.t.toLowerCase();
  const head = (entry.h || '').toLowerCase();
  for (const term of terms) {
    if (!term) continue;
    let hits = 0;
    let at = -1;
    while (hits < 4 && (at = entry.x.indexOf(term, at + 1)) !== -1) hits++;
    score += hits;
    if (title.includes(term)) score += 3;
    if (head.includes(term)) score += 2;
  }
  return terms.length ? score / terms.length : 0;
}

interface Result {
  entry: Entry;
  score: number;
  conf: number | null; // semantic relative confidence 0..1, null if lexical-only
}

function runSearch(query: string): Result[] {
  if (!index) return [];
  const terms = query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const lex = index.entries.map((e) => lexScore(e, terms));
  const maxLex = Math.max(...lex, 1);

  let sem: number[] | null = null;
  if (model && modelState === 'ready') {
    const qv = embed(model, query);
    sem = index.entries.map((e) => {
      const v = decodeVec(e);
      let dot = 0;
      for (let d = 0; d < index!.dims; d++) dot += qv[d] * v[d];
      return dot / 127;
    });
  }

  const scored = index.entries.map((e, i) => ({
    entry: e,
    lex: lex[i] / maxLex,
    sem: sem ? sem[i] : null,
  }));

  let results: Result[];
  if (sem) {
    const maxSem = Math.max(...sem, 1e-6);
    // conf displays the blended score normalized to the top hit, so the
    // shown confidences are monotone with the displayed order.
    const blended = scored.map(
      (r) => 0.75 * Math.max(0, r.sem! / maxSem) + 0.25 * r.lex
    );
    const maxBlend = Math.max(...blended, 1e-6);
    results = scored
      .map((r, i) => ({
        entry: r.entry,
        score: blended[i],
        conf: blended[i] / maxBlend,
      }))
      .filter((r) => r.score > 0.05);
  } else {
    results = scored
      .filter((r) => r.lex > 0)
      .map((r) => ({ entry: r.entry, score: r.lex, conf: null }));
  }

  results.sort((a, b) => b.score - a.score);
  // dedupe near-identical chunks (repeated stress-test sections)
  const seen = new Set<string>();
  const out: Result[] = [];
  for (const r of results) {
    const key = `${r.entry.t}::${r.entry.h || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
    if (out.length === 5) break;
  }
  return out;
}

// ── UI ──

const QUICK = [
  { t: 'Writing', u: '/blog', s: 'All posts' },
  { t: 'Now', u: '/now', s: 'What I’m focused on' },
  { t: 'Home', u: '/', s: 'About & contact' },
];

let overlay: HTMLDivElement | null = null;
let input: HTMLInputElement;
let list: HTMLUListElement;
let statusEl: HTMLDivElement;
let progressEl: HTMLDivElement;
let open = false;
let active = 0;
let current: { u: string }[] = [];

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function buildUI(): void {
  if (overlay) return;
  overlay = document.createElement('div');
  overlay.className = 'kbar-overlay';
  overlay.innerHTML = `
    <div class="kbar" role="dialog" aria-modal="true" aria-label="Search">
      <div class="kbar-progress"><span></span></div>
      <input class="kbar-input" type="text" autocomplete="off" spellcheck="false"
             placeholder="Search posts and pages…" aria-label="Search" />
      <div class="kbar-status" aria-live="polite"></div>
      <ul class="kbar-results" role="listbox"></ul>
      <div class="kbar-hints"><span>↑↓ navigate</span><span>↵ open</span><span>esc close</span></div>
    </div>`;
  document.body.appendChild(overlay);
  input = overlay.querySelector('.kbar-input')!;
  list = overlay.querySelector('.kbar-results')!;
  statusEl = overlay.querySelector('.kbar-status')!;
  progressEl = overlay.querySelector('.kbar-progress')!;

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
      const url = current[active].u;
      if (e.metaKey || e.ctrlKey) window.open(url, '_blank');
      else location.assign(url);
      closePalette();
    }
  });
}

function paintActive(): void {
  Array.from(list.children).forEach((li, i) => {
    li.classList.toggle('active', i === active);
    li.setAttribute('aria-selected', i === active ? 'true' : 'false');
  });
  const el = list.children[active] as HTMLElement | undefined;
  el?.scrollIntoView({ block: 'nearest' });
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

function render(): void {
  const q = input.value.trim();
  active = 0;
  if (!q) {
    current = QUICK;
    list.innerHTML = QUICK.map(
      (r, i) => `
      <li class="kbar-item" role="option" id="kbar-opt-${i}">
        <div class="kbar-main"><span class="kbar-title">${esc(r.t)}</span>
        <span class="kbar-snippet">${esc(r.s)}</span></div>
        <span class="kbar-kind">page</span>
      </li>`
    ).join('');
    statusEl.textContent = statusText();
  } else if (!index) {
    list.innerHTML = `<li class="kbar-empty">Loading index…</li>`;
    current = [];
    loadIndex().then(() => open && render());
  } else {
    const results = runSearch(q);
    current = results.map((r) => ({ u: r.entry.u }));
    if (results.length === 0) {
      list.innerHTML = `<li class="kbar-empty">No matches for “${esc(q)}”.</li>`;
    } else {
      list.innerHTML = results
        .map((r, i) => {
          const conf = r.conf !== null ? Math.round(r.conf * 100) : null;
          return `
          <li class="kbar-item" role="option" id="kbar-opt-${i}">
            <div class="kbar-main">
              <span class="kbar-title">${esc(r.entry.t)}${r.entry.h ? `<span class="kbar-crumb"> › ${esc(r.entry.h)}</span>` : ''}</span>
              <span class="kbar-snippet">${esc(r.entry.s)}</span>
            </div>
            ${
              conf !== null
                ? `<span class="kbar-conf" title="relative confidence ${conf}%" aria-label="relative confidence ${conf}%"><i style="width:${conf}%"></i></span>`
                : ''
            }
          </li>`;
        })
        .join('');
    }
    statusEl.textContent = statusText();
  }
  progressEl.classList.remove('busy');
  Array.from(list.children).forEach((li, i) => {
    li.addEventListener('mouseenter', () => {
      active = i;
      paintActive();
    });
    li.addEventListener('mousedown', (e) => e.preventDefault());
    li.addEventListener('click', () => {
      if (current[i]) {
        location.assign(current[i].u);
        closePalette();
      }
    });
  });
  paintActive();
  input.setAttribute('aria-activedescendant', `kbar-opt-${active}`);
}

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
// download only once the browser is idle so it never competes with page load.
const idle = (fn: () => void, timeout: number) =>
  'requestIdleCallback' in window
    ? (window as any).requestIdleCallback(fn, { timeout })
    : setTimeout(fn, timeout);
idle(() => loadIndex(), 2500);
// Respect Data Saver: then the model only downloads if search is opened.
const saveData = (navigator as any).connection?.saveData === true;
if (!saveData) idle(() => loadModel(), 6000);
