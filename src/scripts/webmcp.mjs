import { MCP_TOOLS, siteTool, validate } from '../lib/agent-tools.mjs';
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

// Only the stateless MCP Worker talks to Cal.com and the feedback form.
// Never follow redirects or retry a submission if its outcome is uncertain.
async function remoteCall(endpoint, name, args, signal) {
  const id = crypto.randomUUID();
  const response = await fetch(endpoint, {
    method: 'POST', credentials: 'omit', redirect: 'error', signal,
    headers: {
      'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2025-11-25',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }),
  });
  if (response.status === 429) {
    const wait = response.headers.get('Retry-After') || '60';
    throw new Error(`Rate limit reached (429). Wait ${wait} seconds before trying again.`);
  }
  if (!response.ok) throw new Error(`MCP request failed (${response.status}).`);
  const reply = await response.json();
  if (reply.id !== id) throw new Error('Mismatched MCP response.');
  if (reply.error) throw new Error(reply.error.message);
  if (reply.result?.isError) throw new Error(reply.result.content[0].text);
  if (reply.result?.structuredContent) return reply.result.structuredContent;
  // A previous Worker release may still return text-only JSON during rollout.
  // Recognize a successful submission without sending the message twice.
  const text = reply.result?.content?.[0]?.text;
  if (text) return JSON.parse(text);
  throw new Error('Missing MCP result.');
}

export async function register(context, origin, endpoint = MCP_URL) {
  for (const tool of MCP_TOOLS) {
    const { readOnlyHint, openWorldHint } = tool.annotations;
    try {
      await context.registerTool({
        ...tool,
        annotations: { readOnlyHint, consequentialHint: !readOnlyHint, untrustedContentHint: openWorldHint },
        async execute(args = {}, options) {
          validate(tool, args);
          const signal = options?.signal;
          signal?.throwIfAborted();
          if (tool.name === 'book_meeting' || tool.name === 'send_feedback') {
            return remoteCall(endpoint, tool.name, args, signal);
          }
          return siteTool(tool.name, args, origin, signal, { query: staticQuery, embed: staticEmbed });
        },
      });
    } catch (error) {
      console.warn('Could not register WebMCP tool', tool.name, error);
    }
  }
}
