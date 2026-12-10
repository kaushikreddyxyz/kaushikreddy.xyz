// Show keyword matches while the browser worker retrieves by embeddings.
// Workers AI reranks the first 30 candidates. The remainder stays in local order.

import { collectFacetPages, patternText, type SearchMode, type Result } from './search-matching';
import { compareResults, SearchRanker, type SearchIndex } from './search-ranking';
import { rerankPassage, rerankShortlist } from './search-candidates';
import { SearchSpelling } from './search-spelling';

import type { ModelReply, ModelRequest } from './search-model.worker';

type SearchSurface = 'palette' | 'page';
type SearchUpdate = { kind: 'model' } | { kind: 'retrieval' | 'rerank'; surface: SearchSurface };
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
export let modelState: 'idle' | 'loading' | 'ready' | 'failed' = 'idle';
let indexPromise: Promise<void> | null = null;
export let indexLoadFailed = false;

let ranker: SearchRanker | null = null;
let spelling: SearchSpelling | null = null;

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
          e.x = `${e.t} ${e.h || ''} ${patternText(e)}`.normalize('NFKC').toLowerCase();
          e.s = e.o.slice(0, 180);
        });
        indexFacets = collectFacetPages(loaded.entries);
        index = loaded;
        ranker = new SearchRanker(loaded);
        spelling = new SearchSpelling(loaded.entries);
      })
      .catch(() => {
        indexLoadFailed = true;
        indexPromise = null;
      });
  }
  return indexPromise;
}

let modelWorker: Worker | undefined;
let nextQuery = 0;
const retrieval: Partial<Record<SearchSurface, {
  key: string; id: number; result?: { query: string; hits: Result[] };
}>> = {};

function modelFailed(): void {
  modelWorker?.terminate();
  modelWorker = undefined;
  modelState = 'failed';
  notify({ kind: 'model' });
}

function getModelWorker(): Worker | undefined {
  if (modelWorker) return modelWorker;
  try {
    modelWorker = new Worker(new URL('./search-model.worker.ts', import.meta.url), { type: 'module' });
    modelWorker.onerror = modelFailed;
    return modelWorker;
  } catch {
    return undefined;
  }
}

export function warmSearchModel(): void {
  if (!saveData && modelState === 'idle') getModelWorker()?.postMessage('warm');
}

function loadModel(): void {
  if (modelState !== 'idle' || !index) return;
  const worker = getModelWorker();
  if (!worker) {
    modelState = 'failed';
    return;
  }
  modelState = 'loading';
  const entries = index.entries;
  worker.onmessage = ({ data }: MessageEvent<ModelReply>) => {
    if (data.kind === 'failed') return modelFailed();
    if (data.kind === 'ready') {
      modelState = 'ready';
      notify({ kind: 'model' });
      return;
    }
    for (const surface of ['palette', 'page'] as const) {
      const request = retrieval[surface];
      if (request?.id !== data.id) continue;
      request.result = {
        query: data.query,
        hits: data.hits.map(({ position, score, conf }) => ({ entry: entries[position], score, conf, source: 'local' })),
      };
      notify({ kind: 'retrieval', surface });
    }
  };
  worker.postMessage({ kind: 'load', index } satisfies ModelRequest);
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

// Use the cached model when cloud reranking fails. Save-Data users stay lexical-only.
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
        docs: cands.map(({ entry }) => rerankPassage(entry, text)),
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

export function smartResults(
  surface: SearchSurface, text: string, scopes: string[], tags: string[], limit: number, mode: SearchMode
): Result[] {
  if (!ranker) return [];
  if (mode !== 'smart' || !text) {
    rerankRequests[surface]?.controller.abort();
    delete rerankRequests[surface];
    delete retrieval[surface];
    return ranker.search(text, scopes, tags, limit, mode);
  }

  let query = text.normalize('NFKC');
  const depth = Math.max(limit, RERANK_DEPTH);
  if (!saveData) loadModel();
  const keywordPreview = () => {
    const literal = ranker!.search(query, scopes, tags, depth, mode);
    // The cold keyword preview has no model vocabulary to protect ordinary
    // words outside the site. Correct a phrase only if it has no literal hits.
    if (/\s/.test(query.trim()) && literal.length) return literal;
    const corrected = spelling?.correct(query) ?? query;
    if (corrected === query) return literal;
    query = corrected;
    return ranker!.search(query, scopes, tags, depth, mode);
  };
  let cands: Result[];
  if (modelState === 'ready' && modelWorker) {
    const key = JSON.stringify([rerankKey(query, scopes, tags), depth]);
    if (retrieval[surface]?.key !== key) {
      const id = ++nextQuery;
      retrieval[surface] = { key, id };
      rerankRequests[surface]?.controller.abort();
      delete rerankRequests[surface];
      modelWorker.postMessage({ kind: 'rank', id, text: query, scopes, tags, limit: depth } satisfies ModelRequest);
    }
    const result = retrieval[surface]?.result;
    if (!result) return keywordPreview().slice(0, limit);
    ({ query, hits: cands } = result);
  } else {
    cands = keywordPreview();
  }
  // Wait for the embedding shortlist so a query only sends one batch.
  if (modelState === 'loading' || cloudState === 'failed') return cands.slice(0, limit);

  const head = modelState === 'ready'
    ? rerankShortlist(cands, ranker.search(query, scopes, tags, RERANK_DEPTH, mode), RERANK_DEPTH)
    : cands.slice(0, RERANK_DEPTH);
  if (!head.length) return [];
  const submitted = new Set(head.map(hit => hit.entry.u));
  const tail = cands.filter(hit => !submitted.has(hit.entry.u));
  const key = JSON.stringify([rerankKey(query, scopes, tags), head.map(hit => hit.entry.u)]);
  const request = rerankRequests[surface];
  if (request?.key !== key) scheduleRerank(surface, key, query, head);
  const scores = request?.key === key ? request.scores : undefined;
  if (!scores) return cands.slice(0, limit); // local order until scores land
  // Cross-encoder sigmoids run conservative (a clearly-relevant pair can
  // score ~0.5): sqrt stretches them toward the cosine-confidence scale
  // the weak-match thresholds were calibrated for, without changing the order.
  const ranked = head
    .map((r, i): Result => ({ ...r, conf: Math.sqrt(scores[i]), source: 'cloud' }))
    .sort(compareResults);
  const results = [...ranked, ...tail].slice(0, limit);
  if (modelState !== 'ready') return results;
  // Cosine confidence and cloud relevance use different scales.
  // Rank weights let the presentation normalize both stages together.
  return results.map((hit, i) => ({ ...hit, relevanceWeight: 1 / (i + 1) }));
}
