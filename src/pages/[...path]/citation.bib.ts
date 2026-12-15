import type { APIRoute } from 'astro';
import { catalog, type DocumentInfo } from '../../lib/catalog';
import { bibtex } from '../../lib/citation';

export async function getStaticPaths() {
  return (await catalog(import.meta.env.SITE)).map(doc => ({
    params: { path: decodeURIComponent(new URL(doc.url).pathname.slice(1, -1)) || undefined },
    props: { doc },
  }));
}

export const GET: APIRoute<{ doc: DocumentInfo }> = ({ props, url }) =>
  new Response(bibtex({ ...props.doc, url: new URL('./', url).href }), {
    headers: { 'Content-Type': 'application/x-bibtex; charset=utf-8' },
  });
