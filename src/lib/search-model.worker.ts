/// <reference lib="webworker" />

import { parseModelBin } from './m2v.js';
import { SearchRanker, type SearchIndex } from './search-ranking';
import { SearchSpelling } from './search-spelling';

const worker = self as unknown as DedicatedWorkerGlobalScope;
// Update the cache version whenever the model or vocabulary changes.
const modelCache = 'site-search-model-v1';
const paths = ['/search/vocab.json', '/search/m2v.bin'] as const;

async function fetchAsset(path: string): Promise<Response> {
  // The model is about 8 MB, so give the low-priority transfer time on mobile.
  const response = await fetch(path, { priority: 'low', signal: AbortSignal.timeout(90000) });
  if (!response.ok) throw new Error('Search model unavailable');
  return response;
}

const cache = worker.caches?.open(modelCache).catch(() => undefined);

let warming: Promise<void> | undefined;

export type ModelRequest = 'warm' | { kind: 'load'; index: SearchIndex } | {
  kind: 'rank'; id: number; text: string; scopes: string[]; tags: string[]; limit: number;
};
export type ModelReply = { kind: 'ready' } | { kind: 'failed' } | {
  kind: 'results'; id: number; query: string; hits: { position: number; score: number; conf: number | null }[];
};

let ranker: SearchRanker | undefined;
let spelling: SearchSpelling | undefined;
const positions = new Map<SearchIndex['entries'][number], number>();

worker.onmessage = async ({ data }: MessageEvent<ModelRequest>) => {
  if (data === 'warm') {
    warming ??= (async () => {
      const storage = await cache;
      if (!storage) return;
      await Promise.allSettled(paths.map(async path => {
        if (!await storage.match(path)) await storage.put(path, await fetchAsset(path));
      }));
    })();
    return;
  }
  if (data.kind === 'rank') {
    const { id, text, scopes, tags, limit } = data;
    try {
      const query = spelling?.correct(text) ?? text;
      const hits = ranker?.search(query, scopes, tags, limit, 'smart').map(({ entry, score, conf }) =>
        ({ position: positions.get(entry)!, score, conf })
      ) ?? [];
      worker.postMessage({ kind: 'results', id, query, hits } satisfies ModelReply);
    } catch {
      worker.postMessage({ kind: 'failed' } satisfies ModelReply);
    }
    return;
  }
  try {
    await warming;
    const storage = await cache;
    const getAsset = async (path: string): Promise<Response> => {
      const cached = await storage?.match(path);
      if (cached) return cached;
      const response = await fetchAsset(path);
      await storage?.put(path, response.clone()).catch(() => {});
      return response;
    };
    const [vocab, weights] = await Promise.all(paths.map(getAsset));
    const [meta, bytes] = await Promise.all([vocab.json(), weights.arrayBuffer()]);
    const model = { ...parseModelBin(bytes, meta.meta), vocab: meta.vocab, unkId: meta.meta.unkId };
    if (model.dims !== data.index.dims) throw new Error('Search model does not match index');
    data.index.entries.forEach((entry, position) => positions.set(entry, position));
    ranker = new SearchRanker(data.index, model);
    spelling = new SearchSpelling(data.index.entries, word => Object.hasOwn(model.vocab, word));
    worker.postMessage({ kind: 'ready' } satisfies ModelReply);
  } catch {
    worker.postMessage({ kind: 'failed' } satisfies ModelReply);
  }
};
