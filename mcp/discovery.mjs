// The registry manifest supplies identity and transport. The server card
// describes how to connect; tools/list remains authoritative for tools.
import manifest from './server.json' with { type: 'json' };

const { name, title, description, version } = manifest;
export const serverInfo = { name, title, version };
export const versions = ['2025-11-25', '2025-06-18', '2025-03-26'];
export const cardType = 'application/mcp-server-card+json';
export const catalogType = 'application/ai-catalog+json';
export const cardAlias = '/.well-known/mcp/server-card.json';
export const catalogPath = '/.well-known/ai-catalog.json';
export const legacyPath = '/.well-known/mcp.json';
export const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, If-None-Match',
  'Access-Control-Expose-Headers': 'ETag',
  'Cache-Control': 'public, max-age=3600',
};

// Cloudflare static assets return 405 for OPTIONS. Handle conditional
// cross-origin browser requests here and leave GET/HEAD to the asset store.
export function preflight(request) {
  if (request.method !== 'OPTIONS') return null;
  const { pathname } = new URL(request.url);
  if (![cardAlias, catalogPath, legacyPath].includes(pathname)) return null;
  return new Response(null, { status: 204, headers: cors });
}

export function discovery(site, endpoint = manifest.remotes[0].url) {
  const remote = { ...manifest.remotes[0], url: endpoint };
  const card = {
    $schema: 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json',
    ...serverInfo, description,
    websiteUrl: endpoint === manifest.remotes[0].url ? manifest.websiteUrl : site + '/',
    remotes: [{ ...remote, supportedProtocolVersions: versions }],
  };
  const catalog = {
    specVersion: '0.9',
    entries: [{
      identifier: 'urn:air:kaushikreddy.xyz:writing:mcp', type: cardType,
      url: endpoint.replace(/\/$/, '') + '/server-card',
    }],
  };
  const legacy = { servers: [{
    name, url: endpoint, transport: remote.type, auth: 'none', description,
    documentation: site + '/agents/',
  }] };
  return { card, catalog, legacy };
}
