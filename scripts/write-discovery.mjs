import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cardAlias, catalogPath, catalogType, cors, discovery, legacyPath } from '../mcp/discovery.mjs';

export async function writeDiscovery(dist, site, endpoint) {
  const { card, catalog, legacy } = discovery(site, endpoint);
  await mkdir(join(dist, '.well-known/mcp'), { recursive: true });
  let headers = '';
  for (const [path, value, type] of [
    [catalogPath, catalog, catalogType],
    [cardAlias, card, 'application/json'],
    [legacyPath, legacy, 'application/json'],
  ]) {
    await writeFile(join(dist, path), JSON.stringify(value, null, 2) + '\n');
    headers += '\n' + path + '\n  Content-Type: ' + type + '\n';
    for (const [key, val] of Object.entries(cors)) headers += '  ' + key + ': ' + val + '\n';
  }
  await appendFile(join(dist, '_headers'), headers);
}
