import { preflight } from '../mcp/discovery.mjs';
import { DEFAULT_ORIGIN, FEEDBACK_FORM_URL } from '../src/lib/site-actions.mjs';

// Only redirect public reads while the content site has its own origin.
const sections = /^\/(agents|blog|notes|research|tags|now|search|raw|embed|social)(\/|$)/;
const files = new Set(['/api/posts.json', '/api/search.json', '/catalog.json', '/actions.json',
  '/llms-full.txt', '/rss.xml', '/sitemap.xml', '/opensearch.xml', '/citation.bib']);

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    const read = request.method === 'GET' || request.method === 'HEAD';
    if (read && /^\/feedback\/?$/.test(url.pathname)) return Response.redirect(FEEDBACK_FORM_URL, 302);
    if (read && (sections.test(url.pathname) || files.has(url.pathname))) {
      const destination = new URL(env.SITE_ORIGIN || DEFAULT_ORIGIN);
      if (url.origin !== destination.origin) {
        destination.pathname = url.pathname;
        destination.search = url.search;
        return new Response(null, { status: 307, headers: {
          Location: destination.href, 'Cache-Control': 'no-store',
        } });
      }
    }
    return preflight(request) ?? env.ASSETS.fetch(request);
  },
};
