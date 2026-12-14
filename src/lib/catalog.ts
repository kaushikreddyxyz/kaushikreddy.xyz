import { getCollection } from 'astro:content';
import { publication } from './publication';

export const collections = ['blog', 'notes', 'research'] as const;
export type WritingCollection = typeof collections[number];

export async function publishedEntries() {
  const [pages, ...writing] = await Promise.all([
    getCollection('pages', ({ data }) => !data.draft),
    ...collections.map(c => getCollection(c, ({ data }) => !data.draft)),
  ] as const);
  // Only standalone entries with an actual page wrapper are public.
  const standalone = ['home', 'now'].map(slug => {
    const page = pages.find(p => p.id.replace(/\.mdx?$/, '') === slug);
    if (!page) throw new Error(`Missing or unpublished required page: ${slug}`);
    return page;
  });
  // Astro can return entries in filesystem order. Stable ordering also keeps
  // the search index's seeded calibration and equal-score results repeatable.
  const articles = writing.flat().sort((a, b) =>
    collections.indexOf(a.collection) - collections.indexOf(b.collection) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return [...standalone, ...articles];
}

type PublishedEntry = Awaited<ReturnType<typeof publishedEntries>>[number];

export function articleMarkdownPath(path: string) {
  return '/raw' + path.replace(/\/$/, '') + '.md';
}

export function describe(entry: PublishedEntry, origin: string) {
  const { collection, data } = entry;
  const slug = entry.id.replace(/\.mdx?$/, '');
  const encoded = slug.split('/').map(encodeURIComponent).join('/');
  const article = entry.collection === 'pages' ? null : entry.data;
  const path = article ? `/${collection}/${encoded}/` : slug === 'home' ? '/' : `/${encoded}/`;
  const url = new URL(path, origin).href;
  const tags = [...new Set(article?.tags.map(t => t.toLowerCase()) ?? [])];
  const updated = entry.collection === 'pages' ? entry.data.updated : entry.data.updatedDate;
  const sample = tags.includes('demo') || /\[filler\b/i.test(data.title + '\n' + entry.body);
  const authors = article?.authors ?? ['Kaushik Reddy'];
  const pdf = article ? article.pdf ?? null : null;
  const code = entry.collection === 'research' ? publication(entry.data).code : undefined;
  const mirrors = (article?.alsoOn ?? []).map(link => ({
    kind: link.kind, url: new URL(link.url, url).href,
  }));
  const rawPath = article ? articleMarkdownPath(path) : `/raw/pages/${encoded}.md`;
  // Scholar is for explicitly identified papers with a locally checked, authored PDF.
  const scholarly = collection === 'research' && !sample && !!article?.scholarly &&
    !!article.pdf?.startsWith('/') && new URL(article.pdf, origin).pathname.startsWith(path);
  return {
    collection, slug, title: data.title, description: data.description ?? '',
    authors, date: article?.pubDate.toISOString().slice(0, 10) ?? null,
    updated: updated?.toISOString().slice(0, 10) ?? null, tags, sample, scholarly,
    url, raw_url: new URL(rawPath, origin).href,
    citation_url: url + 'citation.bib', pdf_url: pdf ? new URL(pdf, origin).href : null,
    code_url: code ? new URL(code, url).href : null, mirrors,
  };
}

export type DocumentInfo = ReturnType<typeof describe>;

export async function catalog(origin: string) {
  return (await publishedEntries()).map(entry => describe(entry, origin));
}
