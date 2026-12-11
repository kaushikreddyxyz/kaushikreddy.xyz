import type { APIRoute } from 'astro';
import { getEmbedTitles } from '../lib/embed-pages';

export const prerender = true;
export const GET: APIRoute = async () => Response.json(await getEmbedTitles());
