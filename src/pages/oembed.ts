import type { APIRoute } from 'astro';
import type { Runtime } from '@astrojs/cloudflare';
import { EMBED_HEIGHT, EMBED_WIDTH, SQUARE_EMBED_SIZE, iframeHTML, pagePath } from '../lib/embed';

export const prerender = false;

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'Access-Control-Allow-Origin': '*', Vary: 'User-Agent' } });
}

function dimension(raw: string | null, preferred: number): number | null {
  if (raw === null) return preferred;
  if (!/^\d+$/.test(raw) || Number(raw) === 0) return null;
  return Math.min(Number(raw), preferred);
}

// The Worker reads only this site's prerendered title map, so it needn't bundle
// article bodies or fetch the URL supplied by a consumer.
async function getTitles(url: URL, locals: App.Locals): Promise<Record<string, string>> {
  if (import.meta.env.DEV) {
    const { getEmbedTitles } = await import('../lib/embed-pages');
    return getEmbedTitles();
  }
  const { ASSETS } = (locals as Runtime).runtime.env;
  const response = await ASSETS.fetch(new URL('/embed-catalog.json', url).href);
  if (!response.ok) throw new Error('Embed catalog unavailable');
  return response.json();
}

export const GET: APIRoute = async ({ request, url, site, locals }) => {
  const params = url.searchParams;
  if ((params.get('format') ?? 'json').toLowerCase() !== 'json') {
    return json({ error: 'Only the JSON format is available.' }, 501);
  }

  let target: URL;
  try {
    target = new URL(params.get('url') ?? '');
  } catch {
    return json({ error: 'Provide an absolute page URL.' }, 400);
  }
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) {
    return json({ error: 'Provide an HTTP or HTTPS page URL without credentials.' }, 400);
  }
  if (target.origin !== (site ?? url).origin && !(import.meta.env.DEV && target.origin === url.origin)) {
    return json({ error: 'This page has no embed.' }, 404);
  }

  const square = params.get('shape') === 'square';
  let width = dimension(params.get('maxwidth'), square ? SQUARE_EMBED_SIZE : EMBED_WIDTH);
  let height = dimension(params.get('maxheight'), square ? SQUARE_EMBED_SIZE : EMBED_HEIGHT);
  if (width === null || height === null) {
    return json({ error: 'maxwidth and maxheight must be positive integers.' }, 400);
  }
  if (square) {
    width = Math.min(width, height);
    height = width;
  }

  let titles: Record<string, string>;
  try {
    titles = await getTitles(url, locals);
  } catch {
    return json({ error: 'Embed catalog unavailable.' }, 503);
  }
  const title = titles[pagePath(target.pathname)];
  if (title === undefined) return json({ error: 'This page has no embed.' }, 404);

  const author = 'Kaushik Reddy';
  const home = new URL('/', target).href;
  const wordpress = /^WordPress\/\d/i.test(request.headers.get('User-Agent') ?? '');
  return json({
    version: '1.0', type: 'rich', title,
    author_name: author, author_url: home, provider_name: author, provider_url: home,
    width, height, html: iframeHTML(target, title, width, height, { square, wordpress }),
  });
};
