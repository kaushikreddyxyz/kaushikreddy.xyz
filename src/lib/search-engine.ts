// Show keyword matches while the browser worker retrieves by embeddings.
// Workers AI reranks the first 30 candidates. The remainder stays in local order.

import { collectFacetPages, type SearchMode, type Result } from './search-matching';
import { compareResults, SearchRanker, type SearchIndex } from './search-ranking';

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

let modelWorker: Worker | undefined;
let nextQuery = 0;
const retrieval: Partial<Record<SearchSurface, { key: string; id: number; hits?: Result[] }>> = {};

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
      request.hits = data.hits.map(({ position, score, conf }) => ({ entry: entries[position], score, conf }));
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

  const depth = Math.max(limit, RERANK_DEPTH);
  if (!saveData) loadModel();
  const queryKey = rerankKey(text, scopes, tags);
  let cands: Result[];
  if (modelState === 'ready' && modelWorker) {
    const key = JSON.stringify([queryKey, depth]);
    if (retrieval[surface]?.key !== key) {
      const id = ++nextQuery;
      retrieval[surface] = { key, id };
      rerankRequests[surface]?.controller.abort();
      delete rerankRequests[surface];
      modelWorker.postMessage({ kind: 'rank', id, text, scopes, tags, limit: depth } satisfies ModelRequest);
    }
    const hits = retrieval[surface]?.hits;
    if (!hits) return ranker.search(text, scopes, tags, limit, mode);
    cands = hits;
  } else {
    cands = ranker.search(text, scopes, tags, depth, mode);
  }
  // Wait for the embedding shortlist so a query only sends one batch.
  if (!cands.length || modelState === 'loading' || cloudState === 'failed') return cands.slice(0, limit);

  const head = cands.slice(0, RERANK_DEPTH);
  const tail = cands.slice(RERANK_DEPTH);
  const key = JSON.stringify([queryKey, head.map(hit => hit.entry.u)]);
  const request = rerankRequests[surface];
  if (request?.key !== key) scheduleRerank(surface, key, text, head);
  const scores = request?.key === key ? request.scores : undefined;
  if (!scores) return cands.slice(0, limit); // local order until scores land
  // Cross-encoder sigmoids run conservative (a clearly-relevant pair can
  // score ~0.5): sqrt stretches them toward the cosine-confidence scale
  // the weak-match thresholds were calibrated for, without changing the order.
  const ranked = head
    .map((r, i) => ({ ...r, conf: Math.sqrt(scores[i]) }))
    .sort(compareResults);
  const results = [...ranked, ...tail].slice(0, limit);
  if (modelState !== 'ready') return results;
  // Cosine confidence and cloud relevance use different scales.
  // Rank weights let the presentation normalize both stages together.
  return results.map((hit, i) => ({ ...hit, relevanceWeight: 1 / (i + 1) }));
}
