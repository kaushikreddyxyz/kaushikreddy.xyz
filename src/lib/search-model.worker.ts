/// <reference lib="webworker" />

import { parseModelBin } from './m2v.js';

const worker = self as unknown as DedicatedWorkerGlobalScope;
// Update the cache version whenever the model or vocabulary changes.
const modelCache = 'site-search-model-v1';
const paths = ['/search/vocab.json', '/search/m2v.bin'] as const;

async function fetchAsset(path: string): Promise<Response> {
  const response = await fetch(path, { priority: 'low' });
  if (!response.ok) throw new Error('Search model unavailable');
  return response;
}

const cache = worker.caches?.open(modelCache).catch(() => undefined);

let warming: Promise<void> | undefined;

worker.onmessage = async ({ data }: MessageEvent<'warm' | 'load'>) => {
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
    worker.postMessage({ model }, [model.mat.buffer, model.scales.buffer]);
  } catch {
    worker.postMessage({ model: null });
  }
};
