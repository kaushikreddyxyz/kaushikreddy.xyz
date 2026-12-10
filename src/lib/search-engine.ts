// Ranking is an upgrade-in-place ladder, best-effort at every rung:
//   1. lexical — BM25-with-IDF (light stemming, phrase/title boosts)
//      renders instantly the moment the small index arrives;
//   2. cloud — /api/rerank (a bge-reranker-base cross-encoder on
//      Workers AI) rescores the lexical top candidates ~200ms later and
//      reorders the list in place;
//   3. local — when the cloud stage is unavailable or lexical retrieval
//      returns no candidates, the ~7.7MB int8 Model2Vec model gives us
//      on-device semantic retrieval.

import { parseModelBin } from './m2v.js';
import { collectFacetPages, terms, type SearchMode, type Result } from './search-matching';
import { compareResults, hasOnlyRepeatedLetterRuns, SearchRanker, type SearchIndex, type Model } from './search-ranking';

type SearchSurface = 'palette' | 'page';
type SearchUpdate = { kind: 'model' } | { kind: 'rerank'; surface: SearchSurface };
const listeners = new Set<(event: SearchUpdate) => void>();

export function onSearchUpdate(listener: (event: SearchUpdate) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function notify(event: SearchUpdate): void {
  for (const listener of listeners) listener(event);
}

export let index: SearchIndex | null = null;
export let indexFacets: ReturnType<typeof collectFacetPages> | null = null;
export let modelProgress = 0;
export let modelState: 'idle' | 'loading' | 'ready' | 'failed' = 'idle';
let indexPromise: Promise<void> | null = null;
export let indexLoadFailed = false;

let ranker: SearchRanker | null = null;

export function loadIndex(): Promise<void> {
  if (!indexPromise) {
    indexLoadFailed = false;
    indexPromise = fetch('/search/index.json')
      .then((response) => {
        if (!response.ok) throw new Error('Search index unavailable');
        return response.json();
      })
      .then((loaded: SearchIndex) => {
        loaded.entries.forEach((e) => {
          e.x = `${e.t} ${e.h || ''} ${e.o}`.toLowerCase();
          e.s = e.o.slice(0, 180);
        });
        indexFacets = collectFacetPages(loaded.entries);
        index = loaded;
        ranker = new SearchRanker(loaded);
      })
      .catch(() => {
        indexLoadFailed = true;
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
      notify({ kind: 'model' });
    }
    const buf = new Uint8Array(got);
    let off = 0;
    for (const p of parts) {
      buf.set(p, off);
      off += p.length;
    }
    const model: Model = {
      ...parseModelBin(buf.buffer, meta.meta),
      vocab: meta.vocab,
      unkId: meta.meta.unkId,
    };
    modelState = 'ready';
    if (index) ranker = new SearchRanker(index, model);
  } catch {
    modelState = 'failed';
  }
  notify({ kind: 'model' });
}

// ── cloud rerank (Workers AI cross-encoder) ──

export const RERANK_DEPTH = 30;
const saveData = (globalThis.navigator as { connection?: { saveData?: boolean } } | undefined)?.connection?.saveData === true;
let cloudState: 'ok' | 'failed' = 'ok';
let cloudStrikes = 0; // network flakes are forgiven once; server errors fail hard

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
        notify({ kind: 'rerank', surface });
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
export function smartResults(
  surface: SearchSurface, text: string, scopes: string[], tags: string[], limit: number, mode: SearchMode
): Result[] {
  if (!ranker) return [];
  const cloudable =
    mode === 'smart' && cloudState === 'ok' && modelState !== 'ready' && !!text;
  if (!cloudable) return ranker.search(text, scopes, tags, limit, mode);
  const cands = ranker.search(text, scopes, tags, Math.max(limit, RERANK_DEPTH), mode);
  if (!cands.length) {
    // The cross-encoder can only rerank candidates. Try local retrieval
    // for meaningful queries with no keyword match, without sending an empty request.
    if (!saveData && !hasOnlyRepeatedLetterRuns(terms(text)) && ranker.search('', scopes, tags, 1, mode).length) {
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
