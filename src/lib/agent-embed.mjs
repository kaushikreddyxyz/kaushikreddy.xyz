const landingOrigins = ['https://kaushikreddy.xyz', 'https://www.kaushikreddy.xyz'];

export async function getEmbed(origin, url, signal, staticEmbed) {
  const hint = 'Use a page URL such as https://kaushikreddy.xyz/notes/ or a path such as /notes/.';
  let target;
  try {
    target = new URL(url, url.startsWith('/') ? origin : undefined);
  } catch {
    throw new Error(hint);
  }
  if (!['https:', 'http:'].includes(target.protocol) || target.username || target.password ||
      (target.origin !== origin && !landingOrigins.includes(target.origin))) {
    throw new Error(hint);
  }
  // Landing links and relative paths refer to the configured site's catalog.
  // Assign pathname separately so even a leading // can't replace the host.
  const page = new URL(origin);
  page.pathname = target.pathname;
  if (!page.pathname.endsWith('/')) page.pathname += '/';
  page.hash = target.hash;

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
