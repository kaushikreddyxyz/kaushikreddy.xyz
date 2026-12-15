import type { DocumentInfo } from './catalog';
import { buildGrepRegex, excerptsOf, patternText, terms, termRegexes } from './search-matching';
import { SearchRanker, stemOf, type Model, type SearchIndex } from './search-ranking';
import { parseModelBin } from './m2v.js';
import { compilePattern } from './agent-regex';

type Load = (path: string) => Promise<unknown>;
interface Options {
  collection?: string; tag?: string; sort?: string; limit?: number; query?: string;
  mode?: string; whole_word?: boolean; case_sensitive?: boolean; regex?: boolean;
}

// Only explicit semantic requests need the model. Cache decoded data, never
// an in-flight request or Response shared across Worker invocations.
let cachedModel: Model | undefined;
async function semanticModel(load: Load): Promise<Model> {
  if (cachedModel) return cachedModel;
  const [config, bytes] = await Promise.all([load('/search/vocab.json'), load('/search/m2v.bin')]);
  const { meta, vocab } = config as { meta: { unkId: number; rows: number; dims: number }; vocab: Model['vocab'] };
  return cachedModel = { ...parseModelBin(bytes, meta), vocab, unkId: meta.unkId };
}

function compare(a: DocumentInfo, b: DocumentInfo, sort: string) {
  if (sort === 'relevance') return 0;
  if (sort === 'title') return a.title.localeCompare(b.title);
  if (!a.date || !b.date) return Number(!!b.date) - Number(!!a.date);
  return (sort === 'oldest' ? 1 : -1) * a.date.localeCompare(b.date);
}

function search(posts: DocumentInfo[], index: SearchIndex, args: Options, model: Model | null,
  regex?: Awaited<ReturnType<typeof compilePattern>>) {
  const query = args.query!.trim();
  const exact = !!regex || args.mode === 'exact' || args.case_sensitive || args.whole_word;
  const sort = args.sort ?? 'relevance';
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
  const phrase = regex ? null : buildGrepRegex(query, { regex: false, case: !!args.case_sensitive, word: !!args.whole_word });
  const match = regex ?? ((text: string) => excerptsOf(text, [phrase!], 1)[0]);
  const words = exact ? [] : [...new Set(terms(query))];
  const regexes = termRegexes(words);
  const stems = termRegexes(words.map(stemOf).filter((t): t is string => !!t));
  // Keep the browser's hybrid ranking without scanning the full vocabulary
  // for expansions on each request.
  const candidates = exact || (!model && !words.length)
    ? entries.map(entry => ({ entry, score: 0, conf: null }))
    : new SearchRanker({ ...index, entries }, model, false)
      .search(query, [], [], entries.length, model ? 'smart' : 'grep');
  const variants = [...regexes, ...stems];
  const hits = [];
  for (const { entry, score, conf } of candidates) {
    const path = entry.u.split('#')[0];
    const doc = docs.get(path)!;
    const body = patternText(entry);
    const heading = entry.h ?? '';
    const meta = metadata.get(entry.u) ?? '';
    const passage = match(body);
    const inHeading = !!match(heading);
    const metaMatch = match(meta);
    const literal = !!passage || inHeading || !!metaMatch;
    if (!literal && exact) continue;
    // Prefer the actual phrase over any number of scattered keywords.
    const excerpt = passage || (!literal && (excerptsOf(body, regexes, 1)[0] || excerptsOf(body, stems, 1)[0]));
    const section = excerpt || inHeading || (!literal && variants.some(re => heading.search(re) >= 0));
    let snippet = excerpt || (section ? heading : metaMatch || excerptsOf(meta, variants, 1)[0]);
    if (!snippet) {
      if (!conf) continue;
      snippet = body.length > 220 ? body.slice(0, 220) + '…' : body || heading || meta;
    }
    // A strong concept match can outweigh the sample penalty, even when
    // the best passage uses entirely different wording.
    const rank = (literal ? 4 : 0) + (inHeading ? 0.6 : 0) + (metaMatch ? 0.4 : 0)
      + score * (doc.sample && !model ? 0.65 : 1) + (conf ?? 0) - (doc.sample ? 0.25 : 0);
    hits.push({ rank, result: {
      ...doc, canonical_url: doc.url, url: new URL(entry.u, doc.url).href,
      heading: entry.h, snippet,
    } });
  }
  return hits.sort((a, b) => compare(a.result, b.result, sort) || b.rank - a.rank).map(h => h.result);
}

// The Worker and static-only browser previews use the same published assets.
// The HTTP and tool entry points validate these arguments before calling us.
export async function queryCatalog(
  name: 'list_posts' | 'search',
  args: Options,
  load: Load,
) {
  const regex = args.regex ? await compilePattern(args.query!, args.case_sensitive, args.whole_word) : undefined;
  const { posts } = await load('/catalog.json') as { posts: DocumentInfo[] };
  const tag = args.tag?.trim().toLowerCase().replace(/^#/, '');
  const filtered = posts.filter(doc =>
    (!args.collection || doc.collection === args.collection) && (!tag || doc.tags.includes(tag)));
  if (name === 'list_posts') {
    return { posts: filtered.sort((a, b) => compare(a, b, args.sort ?? 'newest')).slice(0, args.limit) };
  }
  if (!filtered.length) return { results: [] };
  const index = await load('/search/index.json') as SearchIndex;
  let model: Model | null = null;
  if (args.mode === 'semantic') {
    try {
      model = await semanticModel(load);
      if (model.dims !== index.dims) model = null;
    } catch {
      // Keep search usable if an optional asset is unavailable.
    }
  }
  const results = search(filtered, index, args, model, regex).slice(0, args.limit ?? 8);
  return args.mode === 'semantic' && !model
    ? { results, warning: 'Semantic search unavailable. Showing keyword results.' }
    : { results };
}
