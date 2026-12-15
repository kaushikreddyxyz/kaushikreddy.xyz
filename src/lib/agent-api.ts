import type { APIRoute } from 'astro';
import type { Runtime } from '@astrojs/cloudflare';
import { MCP_TOOLS, validate } from './agent-tools.mjs';
import { queryCatalog } from './agent-query';
import { InvalidPattern } from './agent-regex';

export function api(name: 'search' | 'list_posts'): APIRoute {
  const tool = MCP_TOOLS.find(t => t.name === name)!;
  const fields: Record<string, { type: string }> = tool.inputSchema.properties;
  return async ({ url, locals }) => {
    const args: Record<string, string | number | boolean> = Object.create(null);
    try {
      for (const [param, value] of url.searchParams) {
        if (param === 'query') throw new Error('Use q for the search query.');
        const key = param === 'q' ? 'query' : param;
        if (Object.hasOwn(args, key)) throw new Error(`Use ${param} only once.`);
        const type = fields[key]?.type;
        if (type === 'boolean' && (value === 'true' || value === 'false')) args[key] = value === 'true';
        else if (type === 'integer' && /^\d+$/.test(value)) args[key] = Number(value);
        else args[key] = value;
      }
      validate(tool, args);
    } catch (err) {
      const error = (err as Error).message.replace(/^(Missing |Unknown parameter: )?query(?= |$)/, '$1q');
      return Response.json({ error, help: '/agents/' }, { status: 400 });
    }
    async function load(path: string) {
      const href = new URL(path, url).href;
      const response = import.meta.env.DEV ? await fetch(href) : await (locals as Runtime).runtime.env.ASSETS.fetch(href);
      if (!response.ok) throw new Error('Missing asset ' + path);
      return path.endsWith('.bin') ? response.arrayBuffer() : response.json();
    }
    try {
      return Response.json(await queryCatalog(name, args, load));
    } catch (error) {
      if (error instanceof InvalidPattern) return Response.json({ error: error.message, help: '/agents/' }, { status: 400 });
      console.error(error);
      return Response.json({ error: 'Published content unavailable. Try /catalog.json or /llms-full.txt.' }, { status: 503 });
    }
  };
}
