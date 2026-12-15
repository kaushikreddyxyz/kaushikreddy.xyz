import { cardAlias, cardType, catalogPath, catalogType, cors, discovery, legacyPath } from '../discovery.mjs';

// Serve only public discovery documents with wildcard CORS. The RPC
// endpoint keeps its separate Origin check and request limits.
export async function discoveryResponse(request, site, endpoint) {
  const { pathname } = new URL(request.url);
  if (!['/server-card', cardAlias, catalogPath, legacyPath].includes(pathname)) return null;
  const headers = new Headers(cors);
  const { method } = request;
  if (method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (method !== 'GET' && method !== 'HEAD') {
    headers.set('Allow', 'GET, HEAD, OPTIONS');
    return new Response(null, { status: 405, headers });
  }
  const { card, catalog, legacy } = discovery(site, endpoint);
  const body = JSON.stringify(pathname === catalogPath ? catalog : pathname === legacyPath ? legacy : card);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
  const tag = '"' + btoa(String.fromCharCode(...new Uint8Array(hash))) + '"';
  headers.set('ETag', tag);
  headers.set('Content-Type', pathname === catalogPath ? catalogType :
    pathname === '/server-card' ? cardType : 'application/json');
  const validators = request.headers.get('If-None-Match')?.split(',') ?? [];
  if (validators.some(v => v.trim().replace(/^W\//, '') === tag || v.trim() === '*')) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(method === 'HEAD' ? null : body, { headers });
}
