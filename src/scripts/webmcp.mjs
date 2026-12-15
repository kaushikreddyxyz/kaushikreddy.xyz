import { registerTools } from './webmcp-client.mjs';
import { siteTool } from '../lib/agent-tools.mjs';
import { MCP_URL } from '../lib/site-actions.mjs';

// Static previews have the published assets but no Worker routes. Load
// local ranking only on demand if a query route is missing.
async function staticQuery(name, args, load, signal) {
  if (args.regex) {
    const { runWorker } = await import('../lib/regex-worker');
    const [catalog, index] = await Promise.all([load('/catalog.json'), load('/search/index.json')]);
    const worker = new Worker(new URL('../lib/agent-regex.worker.ts', import.meta.url),
      { type: 'module', name: 'agent-regex' });
    return runWorker(worker, { args, catalog, index }, signal);
  }
  const { queryCatalog } = await import('../lib/agent-query');
  return queryCatalog(name, args, load);
}

async function staticEmbed(page, signal) {
  const response = await fetch(new URL('/embed-catalog.json', page), { signal });
  if (!response.ok) throw new Error('Embed catalog unavailable.');
  const titles = await response.json();
  if (!Object.hasOwn(titles, page.pathname)) throw new Error('No embed for this page. Use a published page URL.');
  const { iframeHTML } = await import('../lib/embed');
  return { url: page.href, html: iframeHTML(page, titles[page.pathname]) };
}

export function register(context, origin, endpoint = MCP_URL) {
  return registerTools(context, endpoint, (name, args, signal) =>
    siteTool(name, args, origin, signal, { query: staticQuery, embed: staticEmbed }));
}
