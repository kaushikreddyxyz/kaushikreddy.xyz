export async function getEmbed(origin, url, signal, staticEmbed) {
  const hint = 'Provide a page URL on this site or a path starting with /.';
  let page;
  try {
    page = new URL(url, url.startsWith('/') ? origin : undefined);
  } catch {
    throw new Error(hint);
  }
  if (!['https:', 'http:'].includes(page.protocol) || page.origin !== origin || page.username || page.password) {
    throw new Error(hint);
  }
  page.search = page.hash = '';
  if (!page.pathname.endsWith('/')) page.pathname += '/';

  // Static previews have the same public title catalog but no oEmbed handler.
  const endpoint = new URL('/oembed', origin);
  endpoint.searchParams.set('url', page.href);
  endpoint.searchParams.set('format', 'json');
  const response = await fetch(endpoint, { redirect: 'manual', signal });
  if (response.status === 404 && staticEmbed) return staticEmbed(page, signal);
  if (response.status === 404) throw new Error('No embed for this page. Use a published page URL.');
  if (!response.ok) throw new Error(`Embed request failed (${response.status}).`);
  const { html } = await response.json();
  return { url: page.href, html };
}
