import type { APIRoute } from 'astro';
import { readFile } from 'node:fs/promises';
import { describe, publishedEntries } from '../../lib/catalog';
import { portableMarkdown } from '../../lib/portable-markdown.mjs';

export async function getStaticPaths() {
  return (await publishedEntries()).map(entry => {
    const doc = describe(entry, import.meta.env.SITE);
    return {
      params: { path: doc.collection + '/' + doc.slug },
      props: { file: 'src/content/' + doc.collection + '/' + entry.id, canonical: doc.url },
    };
  });
}

export const GET: APIRoute<{ file: string; canonical: string }> = async ({ props, url }) => {
  const base = import.meta.env.DEV ? new URL(new URL(props.canonical).pathname, url) : props.canonical;
  return new Response(portableMarkdown(await readFile(props.file, 'utf8'), base), {
    headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
  });
};
