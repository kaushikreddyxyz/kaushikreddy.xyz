export const EMBED_WIDTH = 540;
export const EMBED_HEIGHT = 200;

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

export function iframeHTML(pageURL: URL, title: string, width = EMBED_WIDTH, height = EMBED_HEIGHT): string {
  const src = new URL('/embed' + pagePath(pageURL.pathname), pageURL);
  return `<iframe src="${escapeAttribute(src.href)}" title="${escapeAttribute(title)}" width="${width}" height="${height}" loading="lazy" style="max-width:100%;border:0"></iframe>`;
}
