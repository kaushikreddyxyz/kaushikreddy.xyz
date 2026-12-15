// Require an explicit Markdown preference. Wildcards alone, including the
// default Accept header sent by fetch(), should keep the HTML experience.
function prefersMarkdown(accept) {
  const weights = new Map();
  for (const range of accept.toLowerCase().split(',')) {
    const [type, ...params] = range.split(';').map(s => s.trim());
    const q = params.find(p => /^q\s*=/.test(p));
    const value = q ? Number(q.slice(q.indexOf('=') + 1)) : 1;
    if (value >= 0 && value <= 1) weights.set(type, Math.max(value, weights.get(type) ?? 0));
  }
  const md = weights.get('text/markdown');
  if (!md) return false;
  const html = weights.get('text/html');
  return html === undefined ? md >= (weights.get('text/*') ?? weights.get('*/*') ?? 0) : md > html;
}

export async function serveDocument(request, raw, assets) {
  const markdown = prefersMarkdown(request.headers.get('Accept') ?? '');
  const target = markdown ? new Request(new URL(raw, request.url), request) : request;
  const asset = await assets.fetch(target);
  const response = new Response(asset.body, asset);
  response.headers.append('Vary', 'Accept');
  if (response.ok || response.status === 304) {
    if (markdown) response.headers.set('Content-Location', raw);
    else response.headers.append('Link', `<${raw}>; rel="alternate"; type="text/markdown"`);
  }
  return response;
}
