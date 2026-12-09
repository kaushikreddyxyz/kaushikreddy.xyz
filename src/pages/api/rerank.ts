// POST /api/rerank — cross-encoder relevance scores for search candidates.
// The site's only dynamic route; everything else is static files. Runs
// bge-reranker-base on Workers AI (~1.4 neurons per call at our candidate
// depth, so the 10k/day free tier covers ~7k searches). The client treats
// any error here as "cloud unavailable" and falls back to on-device
// ranking, so failure degrades quality, never availability.
import type { APIRoute } from 'astro';

export const prerender = false;

const MAX_DOCS = 32;
const MAX_DOC_CHARS = 1600; // keeps each pair under the model's 512-token window

export const POST: APIRoute = async ({ request, locals }) => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });

  let q: unknown, docs: unknown;
  try {
    ({ q, docs } = await request.json());
  } catch {
    return json({ error: 'invalid JSON' }, 400);
  }
  const query = String(q ?? '').slice(0, 400).trim();
  const contexts = (Array.isArray(docs) ? docs : [])
    .slice(0, MAX_DOCS)
    .map((d) => ({ text: String(d ?? '').slice(0, MAX_DOC_CHARS) }));
  if (!query || contexts.length === 0) return json({ error: 'q and docs required' }, 400);

  const ai = (locals as any).runtime?.env?.AI;
  if (!ai) return json({ error: 'AI binding unavailable' }, 503);

  try {
    const out = await ai.run('@cf/baai/bge-reranker-base', { query, contexts, top_k: contexts.length });
    // The model returns results ranked best-first; re-align scores to the
    // input order so the client can zip them with its candidate list.
    const scores = new Array<number | null>(contexts.length).fill(null);
    for (const r of out?.response ?? []) {
      const i = typeof r.index === 'number' ? r.index : r.id;
      if (Number.isInteger(i) && i >= 0 && i < scores.length && Number.isFinite(r.score)) {
        scores[i] = r.score;
      }
    }
    if (!scores.every((score) => score !== null)) {
      return json({ error: 'incomplete rerank response' }, 502);
    }
    // Accept either normalized relevance or logits from the provider.
    const normalized = scores.every((score) => score >= 0 && score <= 1)
      ? scores
      : scores.map((score) => 1 / (1 + Math.exp(-score)));
    return json({ scores: normalized });
  } catch {
    return json({ error: 'rerank failed' }, 502);
  }
};
