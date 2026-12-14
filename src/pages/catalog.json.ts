import type { APIRoute } from 'astro';
import { catalog } from '../lib/catalog';

export const GET: APIRoute = async ({ site, url }) =>
  Response.json({ posts: await catalog(import.meta.env.DEV ? url.origin : site!.origin) });
