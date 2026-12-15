export const EMBED_WIDTH = 540;
export const EMBED_HEIGHT = 200;
export const SQUARE_EMBED_SIZE = 360;
export const WORDPRESS_CARD_SEGMENT = 'wordpress';

// Keep the original path, including its collection, so equal post slugs stay distinct.
export function pagePath(pathname: string): string {
  return pathname.endsWith('/') ? pathname : pathname + '/';
}

function escapeAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export function discoveryURL(pageURL: URL): URL {
  const endpoint = new URL('/oembed', pageURL);
  endpoint.searchParams.set('url', pageURL.origin + pagePath(pageURL.pathname));
  endpoint.searchParams.set('format', 'json');
  return endpoint;
}

export function iframeHTML(pageURL: URL, title: string, width = EMBED_WIDTH, height = EMBED_HEIGHT, { square = false, wordpress = false } = {}): string {
  const path = pagePath(pageURL.pathname);
  const prefix = wordpress ? '/embed/' + WORDPRESS_CARD_SEGMENT : '/embed';
  const src = new URL(prefix + path, pageURL);
  if (wordpress && square) src.searchParams.set('shape', 'square');
  if (!wordpress) src.hash = pageURL.hash;
  const style = square ? 'max-width:100%;height:auto;aspect-ratio:1;border:0' : 'max-width:100%;border:0';
  const label = escapeAttribute(title);
  const frame = `<iframe src="${escapeAttribute(src.href)}" title="${label}" width="${width}" height="${height}" loading="lazy" style="${style}"></iframe>`;
  if (!wordpress) return frame;
  // WordPress uses the blockquote for its no-JS link and to enqueue wp-embed.js.
  return `<blockquote><a href="${escapeAttribute(pageURL.origin + path)}">${label}</a></blockquote>${frame}`;
}
