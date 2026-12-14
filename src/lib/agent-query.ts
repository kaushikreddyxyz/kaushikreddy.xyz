import type { DocumentInfo } from './catalog';
import { buildGrepRegex, excerptsOf, patternText, terms, termRegexes } from './search-matching';
import { SearchRanker, stemOf, type SearchIndex } from './search-ranking';

function compare(a: DocumentInfo, b: DocumentInfo, sort: string) {
  if (sort === 'relevance') return 0;
  if (sort === 'title') return a.title.localeCompare(b.title);
  if (!a.date || !b.date) return Number(!!b.date) - Number(!!a.date);
  return (sort === 'oldest' ? 1 : -1) * a.date.localeCompare(b.date);
}

function search(posts: DocumentInfo[], index: SearchIndex, query: string, exact: boolean, sort: string) {
  const docs = new Map(posts.map(doc => [new URL(doc.url).pathname, doc]));
  // Attach metadata only to the unanchored intro, even when a post starts
  // with a heading. An author match should produce one hit per article.
  const intros = new Map(index.entries.filter(e => !e.u.includes('#')).map(e => [e.u, e]));
  const metadata = new Map<string, string>();
  const entries = index.entries.filter(e => e.u.includes('#') && docs.has(e.u.split('#')[0]))
    .map(e => ({ ...e, x: [e.h, patternText(e)].join('\n').toLowerCase() }));
  for (const [path, doc] of docs) {
    const fields = [doc.title, doc.authors.join(', '), doc.description, ...doc.tags.map(t => '#' + t)];
    const meta = [...new Set(fields.filter(Boolean))].join(' · ');
    metadata.set(path, meta);
    const intro = intros.get(path) ?? { u: path, t: doc.title, h: null, o: '', v: '', x: '' };
    entries.push({ ...intro, x: (meta + '\n' + patternText(intro)).toLowerCase() });
  }
  const phrase = buildGrepRegex(query, { regex: false, case: false, word: false })!;
  const words = [...new Set(terms(query))];
  const regexes = termRegexes(words);
  const stems = termRegexes(words.map(stemOf).filter((t): t is string => !!t));
  const candidates = exact || !words.length
    ? entries.map(entry => ({ entry, score: 0 }))
    : new SearchRanker({ ...index, entries }).search(query, [], [], entries.length, 'grep');
  const variants = [...regexes, ...stems];
  const hits = [];
  for (const { entry, score } of candidates) {
    const path = entry.u.split('#')[0];
    const doc = docs.get(path)!;
    const body = patternText(entry);
    const heading = entry.h ?? '';
    const meta = metadata.get(entry.u) ?? '';
    const passage = excerptsOf(body, [phrase], 1)[0];
    const inHeading = heading.search(phrase) >= 0;
    const metaMatch = meta && excerptsOf(meta, [phrase], 1)[0];
    const literal = !!passage || inHeading || !!metaMatch;
    if (!literal && (exact || !words.length)) continue;
    // Prefer the actual phrase over any number of scattered keywords.
    const excerpt = passage || (!literal && (excerptsOf(body, regexes, 1)[0] || excerptsOf(body, stems, 1)[0]));
    const section = excerpt || inHeading || (!literal && variants.some(re => heading.search(re) >= 0));
    const snippet = excerpt || (section ? heading : metaMatch || excerptsOf(meta, variants, 1)[0]);
    const rank = (literal ? 4 : 0) + (inHeading ? 0.6 : 0) + (metaMatch ? 0.4 : 0)
      + score * (doc.sample ? 0.65 : 1) - (doc.sample ? 0.25 : 0);
    hits.push({ rank, result: {
      ...doc, canonical_url: doc.url, url: section ? new URL(entry.u, doc.url).href : doc.url,
      heading: section ? entry.h : null, snippet,
    } });
  }
  return hits.sort((a, b) => compare(a.result, b.result, sort) || b.rank - a.rank).map(h => h.result);
}

// Both the Worker and a static-only browser preview read the same two assets.
// The HTTP and tool entry points validate these arguments before calling us.
export async function queryCatalog(
  name: 'list_posts' | 'search',
  args: { collection?: string; tag?: string; sort?: string; limit?: number; query?: string; mode?: string },
  load: (path: string) => Promise<unknown>,
) {
  const { posts } = await load('/catalog.json') as { posts: DocumentInfo[] };
  const tag = args.tag?.trim().toLowerCase().replace(/^#/, '');
  const filtered = posts.filter(doc =>
    (!args.collection || doc.collection === args.collection) && (!tag || doc.tags.includes(tag)));
  if (name === 'list_posts') {
    return { posts: filtered.sort((a, b) => compare(a, b, args.sort ?? 'newest')).slice(0, args.limit) };
  }
  const index = await load('/search/index.json') as SearchIndex;
  const results = search(filtered, index, args.query!.trim(), args.mode === 'exact', args.sort ?? 'relevance');
  return { results: results.slice(0, args.limit ?? 8) };
}
