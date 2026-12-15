import type { APIRoute } from 'astro';
import type { Runtime } from '@astrojs/cloudflare';
import { READ_TOOLS, validate } from './agent-tools.mjs';
import { queryCatalog } from './agent-query';
import { InvalidPattern } from './agent-regex';

export function api(name: 'search' | 'list_posts'): APIRoute {
  const tool = READ_TOOLS.find(t => t.name === name)!;
  return async ({ url, locals }) => {
    const params = url.searchParams;
    const args: Record<string, string | number | boolean> = Object.create(null);
    try {
      for (const [key, value] of params) {
        if (params.getAll(key).length > 1 || key === 'query') throw new Error('Use each parameter once and q for the search query.');
        if (['case_sensitive', 'whole_word', 'regex'].includes(key)) {
          if (!['true', 'false'].includes(value)) throw new Error(`${key} must be true or false.`);
          args[key] = value === 'true';
        } else {
          args[key === 'q' ? 'query' : key] = key === 'limit' ? Number(value) : value;
        }
      }
      validate(tool, args);
    } catch (err) {
      return Response.json({ error: (err as Error).message.replace('query', 'q'), help: '/agents/' }, { status: 400 });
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
