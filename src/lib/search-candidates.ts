import { patternText, terms, type Entry, type Result } from './search-matching';

// Fuse ranks because keyword and embedding scores use different scales.
export function rerankShortlist(semantic: Result[], keyword: Result[], limit: number): Result[] {
  const candidates = new Map<string, { result: Result; weight: number }>();
  for (const results of [semantic, keyword]) {
    results.slice(0, limit).forEach((result, rank) => {
      const existing = candidates.get(result.entry.u);
      const weight = 1 / (20 + rank + 1);
      if (existing) existing.weight += weight;
      else candidates.set(result.entry.u, { result, weight });
    });
  }
  return [...candidates.values()]
    .sort((a, b) => b.weight - a.weight)
    .slice(0, limit)
    .map(({ result }) => result);
}

const commonWords = new Set('about are and can did does for from have how into not the their this was what when where which who why with would you your'.split(' '));

export function rerankPassage(entry: Entry, query: string): string {
  const heading = `${entry.t}${entry.h ? ' › ' + entry.h : ''}\n`;
  const size = Math.min(1500, Math.max(0, 1600 - heading.length));
  const text = patternText(entry);
  const keywords = new Set(terms(query).filter(term => !commonWords.has(term)));
  if (text.length <= size || !keywords.size) return heading + text.slice(0, size);

  const matches = [...text.matchAll(/[\p{L}\p{N}]+/gu)]
    .filter(match => keywords.has(match[0].toLowerCase()));
  const coverage = (start: number) => new Set(
    matches.filter(match => match.index >= start && match.index + match[0].length <= start + size)
      .map(match => match[0].toLowerCase()),
  ).size;
  let start = 0;
  let best = coverage(start);
  for (const match of matches) {
    if (best === keywords.size) break;
    const candidate = Math.max(0, Math.min(text.length - size, match.index - 150));
    const score = coverage(candidate);
    if (score > best) {
      start = candidate;
      best = score;
    }
  }
  return heading + text.slice(start, start + size);
}
