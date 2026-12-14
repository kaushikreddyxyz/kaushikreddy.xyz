import { READ_TOOLS, readTool } from '../lib/agent-tools.mjs';

// Static previews have the published assets but no Worker routes. Load
// lexical ranking only on demand if a query route is missing.
async function staticQuery(name, args, load) {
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
