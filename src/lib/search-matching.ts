export interface Entry {
  t: string;
  h: string | null;
  u: string;
  o: string; // original-case chunk text (excerpts render from this)
  p?: string; // continuation beyond the semantic index's text limit
  g?: string[];
  d?: string | null;
  w?: number; // word count of the full page
  l?: number; // word count of the passage before indexing truncates its text
  v: string;
  vec?: Int8Array;
  x: string; // derived: lowercase search text
}

export interface Result {
  entry: Entry;
  score: number;
  conf: number | null; // calibrated absolute confidence, null if lexical-only
  source?: 'local' | 'cloud';
  relevanceWeight?: number; // display-only weight after combining local and cloud rankings
}

export type SearchMode = 'smart' | 'grep';

export interface PatternOptions {
  regex: boolean;
  case: boolean;
  word: boolean;
}

export function buildGrepRegex(text: string, options: PatternOptions): RegExp | null {
  let src = options.regex ? text : text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // JS \b treats accented letters as separators, so "Café" would miss
  // "Café" and "Caf" would match. Apply Unicode boundaries to literals.
  if (options.word && !options.regex) {
    return new RegExp(`(?<![\\p{L}\\p{N}\\p{M}_])${src}(?![\\p{L}\\p{N}\\p{M}_])`, options.case ? 'gu' : 'giu');
  }
  if (options.word) src = `\\b(?:${src})\\b`;
  try {
    return new RegExp(src, options.case ? 'g' : 'gi');
  } catch {
    return null;
  }
}

function findMatches(o: string, regexes: RegExp[]): { i: number; len: number }[] {
  const hits: { i: number; len: number }[] = [];
  for (const re of regexes) {
    for (const m of o.matchAll(re)) {
      hits.push({ i: m.index ?? 0, len: Math.max(m[0].length, 1) });
      if (hits.length > 40) break;
    }
  }
  return hits.sort((a, b) => a.i - b.i);
}

export function patternText(entry: Entry): string {
  return entry.o + (entry.p ?? '');
}

export function patternHits(texts: string[], pattern: RegExp) {
  return texts.map((text, position) => {
    // Count all matches, but transfer only the offsets needed for previews.
    const spans: { i: number; len: number }[] = [];
    let count = 0;
    for (const m of text.matchAll(pattern)) {
      if (count++ < 128) spans.push({ i: m.index!, len: m[0].length });
    }
    return { position, count, spans };
  }).filter((hit) => hit.count > 0)
    .sort((a, b) => b.count - a.count);
}

export function excerptWindows(o: string, hits: { i: number; len: number }[], max: number) {
  const out: { a: number; b: number }[] = [];
  let last = -1;
  for (const h of hits) {
    if (h.i < last) continue;
    let a = Math.max(0, h.i - 70);
    let b = Math.min(o.length, h.i + h.len + 90);
    while (a > 0 && !/\s/.test(o[a])) a--;
    while (b < o.length && !/\s/.test(o[b])) b++;
    out.push({ a, b });
    last = b;
    if (out.length === max) break;
  }
  return out;
}

export function excerptsOf(o: string, regexes: RegExp[], max = 3): string[] {
  return excerptWindows(o, findMatches(o, regexes), max)
    .map(({ a, b }) => (a > 0 ? '… ' : '') + o.slice(a, b).trim() + (b < o.length ? ' …' : ''));
}

export function termRegexes(qTerms: string[]): RegExp[] {
  return qTerms
    .filter((t) => t.length > 1)
    .map((t) => new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'));
}

function sectionOf(e: Entry): string {
  const seg = e.u.split('/')[1] || '';
  if (['blog', 'notes', 'research', 'now'].includes(seg)) return seg;
  return e.u === '/' || e.u.startsWith('/#') ? 'home' : seg || 'home';
}

export function collectFacetPages(entries: Entry[]): {
  docsBySection: Map<string, Set<string>>;
  docsByTag: Map<string, Set<string>>;
} {
  const docsBySection = new Map<string, Set<string>>();
  const docsByTag = new Map<string, Set<string>>();
  const addPage = (facet: Map<string, Set<string>>, key: string, doc: string) => {
    if (!facet.has(key)) facet.set(key, new Set());
    facet.get(key)!.add(doc);
  };

  entries.forEach((entry) => {
    const doc = entry.u.split('#')[0];
    addPage(docsBySection, sectionOf(entry), doc);
    (entry.g || []).forEach((tag) => addPage(docsByTag, tag, doc));
  });

  return { docsBySection, docsByTag };
}

export function filteredEntries(entries: Entry[], scopes: string[], tags: string[]): Entry[] {
  let pool = entries;
  if (scopes.length) pool = pool.filter((e) => scopes.includes(sectionOf(e)));
  if (tags.length) pool = pool.filter((e) => tags.every((t) => (e.g || []).includes(t)));
  return pool;
}

export function terms(text: string): string[] {
  return text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 1);
}
