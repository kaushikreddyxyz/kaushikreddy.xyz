import { READ_TOOLS, readTool } from '../lib/agent-tools.mjs';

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

export async function register(context, origin) {
  for (const tool of READ_TOOLS) {
    try {
      await context.registerTool({
        ...tool,
        annotations: { readOnlyHint: true },
        execute: (args = {}, options) => readTool(tool.name, args, origin, options?.signal, staticQuery),
      });
    } catch (error) {
      console.warn('Could not register WebMCP tool', tool.name, error);
    }
  }
}
