import astro from './dist/_worker.js/index.js';
import catalog from './dist/catalog.json';
import { serveDocument } from './src/lib/markdown-response.mjs';
import { preflight } from './mcp/discovery.mjs';

// Only published pages have a Markdown variant. Use the request's origin
// for asset reads so previews never fetch from the canonical deployment.
const mirrors = new Map(catalog.posts.map(doc => [
  new URL(doc.url).pathname, new URL(doc.raw_url).pathname,
]));

export default {
  async fetch(request, env, context) {
    const discovery = preflight(request);
    if (discovery) return discovery;
    if (new URL(request.url).pathname.startsWith('/.well-known/')) return env.ASSETS.fetch(request);
    if (request.method === 'GET' || request.method === 'HEAD') {
      const { pathname } = new URL(request.url);
      const raw = mirrors.get(pathname.endsWith('/') ? pathname : pathname + '/');
      if (raw) return serveDocument(request, raw, env.ASSETS);

      // Worker-first routes also cover listings and downloads. Forward the
      // original request (including conditional headers) to the asset store.
      if (/^\/(blog|notes|research)\//.test(pathname)) {
        const asset = await env.ASSETS.fetch(request);
        if (asset.status !== 404) return asset;
      }
    }
    return astro.fetch(request, env, context);
  },
};
