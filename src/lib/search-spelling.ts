import type { Entry } from './search-matching';

// Keep code identifiers together so their fragments do not become spelling
// candidates. Only ordinary Latin words are corrected by this dictionary.
const tokens = /[\p{L}\p{M}\p{N}_]+/gu;
const wordForm = /^[A-Za-z][a-z]{3,31}$/;
const alphabetical = /^[a-z]{4,32}$/;
const maxCorrections = 8;

type Passage = Pick<Entry, 't' | 'h' | 'o' | 'p'>;
type Candidate = { word: string; weight: number };
type Correction = { word: string; likelyTypo: boolean; missingVowel: boolean };

const inflections = new Set(['s', 'es', 'd', 'ed', 'en', 'ing', 'ly', 'er', 'ers', 'est']);
const negativePrefixes = new Set(['a', 'dis', 'im', 'in', 'ir', 'mis', 'non', 'un']);

function changesMeaningfulAffix(word: string, candidate: string): boolean {
  const [short, long] = word.length < candidate.length ? [word, candidate] : [candidate, word];
  const redundantS = long === word && word.endsWith('ss') && word.length === candidate.length + 1;
  return (long.startsWith(short) && inflections.has(long.slice(short.length)) && !redundantS) ||
    (long.endsWith(short) && negativePrefixes.has(long.slice(0, long.length - short.length)));
}

function findDifference(a: string, b: string): number {
  let position = 0;
  while (position < a.length && a[position] === b[position]) position++;
  return position;
}

function looksLikeTypo(word: string, candidate: string, prominent: boolean): boolean {
  const at = findDifference(word, candidate);
  if (word.length === candidate.length) {
    return word[at] === candidate[at + 1] && word[at + 1] === candidate[at] &&
      word.slice(at + 2) === candidate.slice(at + 2);
  }
  const [short, long] = word.length < candidate.length ? [word, candidate] : [candidate, word];
  if (long.length !== short.length + 1 || short.slice(at) !== long.slice(at + 1)) return false;
  const repetition = !/[aeiou]/.test(long[at]) && (long[at] === long[at - 1] || long[at] === long[at + 1]);
  return repetition || (prominent && at > 0 && at < short.length);
}

function missingInteriorVowel(word: string, candidate: string): boolean {
  if (candidate.length !== word.length + 1) return false;
  const at = findDifference(word, candidate);
  return at > 0 && at < word.length && /[aeiou]/.test(candidate[at]) &&
    word.slice(at) === candidate.slice(at + 1);
}

function wordsOf(text: string): Set<string> {
  return new Set((text.normalize('NFKC').toLowerCase().match(tokens) ?? [])
    .filter(word => alphabetical.test(word)));
}

// Optimal string alignment distance counts adjacent transpositions as one
// edit. The band limits work to positions within the edit budget.
function editDistance(word: string, candidate: string, budget: number): number {
  const outside = budget + 1;
  let older = new Int8Array(candidate.length + 1);
  let previous = Int8Array.from({ length: candidate.length + 1 }, (_, i) => i);
  let current = new Int8Array(candidate.length + 1);
  for (let i = 1; i <= word.length; i++) {
    const start = Math.max(1, i - budget);
    const end = Math.min(candidate.length, i + budget);
    current[start - 1] = start === 1 ? i : outside;
    if (end < candidate.length) current[end + 1] = outside;
    let minimum = current[start - 1];
    for (let j = start; j <= end; j++) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + Number(word[i - 1] !== candidate[j - 1]),
      );
      if (i > 1 && j > 1 && word[i - 1] === candidate[j - 2] && word[i - 2] === candidate[j - 1]) {
        current[j] = Math.min(current[j], older[j - 2] + 1);
      }
      minimum = Math.min(minimum, current[j]);
    }
    if (minimum > budget) return outside;
    [older, previous, current] = [previous, current, older];
  }
  return previous[candidate.length];
}

export class SearchSpelling {
  private weights = new Map<string, number>();
  private byLength = new Map<number, Candidate[]>();
  private completions = new Map<string, string | null>();
  private prominent = new Set<string>();
  private cache = new Map<string, Correction | null>();
  private indexed = false;

  constructor(private entries: Passage[], private knownWord?: (word: string) => boolean) {}

  private indexWords(): void {
    const add = (text: string, weight: number) => {
      for (const word of wordsOf(text)) {
        this.weights.set(word, (this.weights.get(word) ?? 0) + weight);
        if (weight > 1) this.prominent.add(word);
      }
    };
    // Counting passage occurrences dampens repetitive prose and code.
    // Titles and headings provide additional evidence when edits tie.
    for (const title of new Set(this.entries.map(entry => entry.t))) add(title, 4);
    for (const entry of this.entries) {
      if (entry.h) add(entry.h, 2);
      add(entry.o + (entry.p ?? ''), 1);
    }
    for (const [word, weight] of this.weights) {
      const bucket = this.byLength.get(word.length) ?? [];
      if (!bucket.length) this.byLength.set(word.length, bucket);
      bucket.push({ word, weight });
      for (let length = Math.max(5, word.length - 4); length < word.length; length++) {
        const prefix = word.slice(0, length);
        this.completions.set(prefix, this.completions.has(prefix) ? null : word);
      }
    }
    this.indexed = true;
  }

  private propose(word: string): Correction | null {
    if (!this.indexed) this.indexWords();
    if (this.weights.has(word) || this.knownWord?.(word)) return null;
    const cached = this.cache.get(word);
    if (cached !== undefined) return cached;

    const completion = this.completions.get(word);
    // A uniquely identifiable unfinished title term such as "formatt"
    // can carry enough evidence even when several characters are missing.
    if (completion && /(.)\1$/.test(word) && this.prominent.has(completion)) {
      return { word: completion, likelyTypo: true, missingVowel: false };
    }

    const budget = word.length >= 8 ? 2 : 1;
    let best = word;
    let bestDistance = budget + 1;
    let bestWeight = 0;
    let tied = false;
    for (let length = word.length - budget; length <= word.length + budget; length++) {
      for (const candidate of this.byLength.get(length) ?? []) {
        if (changesMeaningfulAffix(word, candidate.word)) continue;
        const distance = editDistance(word, candidate.word, budget);
        if (distance > budget || distance > bestDistance) continue;
        // Short words have many neighbours. A swap or an internal missing
        // or extra letter provides more evidence than a substitution.
        if (word.length === 4 && !looksLikeTypo(word, candidate.word, true)) continue;
        // Two edits need stronger evidence than a single change.
        if (distance === 2 && (candidate.weight < 2 ||
            (candidate.word.slice(0, 2) !== word.slice(0, 2) && candidate.word.slice(-2) !== word.slice(-2)))) continue;
        if (distance < bestDistance || candidate.weight > bestWeight) {
          best = candidate.word;
          bestWeight = candidate.weight;
          bestDistance = distance;
          tied = false;
        } else if (candidate.weight === bestWeight) {
          tied = true;
        }
      }
    }
    const replacement = tied || best === word ? null : {
      word: best, likelyTypo: looksLikeTypo(word, best, this.prominent.has(best)),
      missingVowel: missingInteriorVowel(word, best),
    };
    // Keep repeated typing fast without accumulating every query in a tab.
    if (this.cache.size >= 256) this.cache.clear();
    this.cache.set(word, replacement);
    return replacement;
  }

  correct(text: string): string {
    if (text.length > 400) return text;
    const normalized = text.normalize('NFKC');
    const queryTokens = [...normalized.matchAll(tokens)];
    const replacements = new Map<number, Correction>();
    let attempts = 0;
    for (const match of queryTokens) {
      const [token] = match;
      if (!wordForm.test(token) || /([a-z])\1{3,}/i.test(token)) continue;
      if (++attempts > maxCorrections) break;
      const correction = this.propose(token.toLowerCase());
      if (correction) replacements.set(match.index!, correction);
    }
    // A confirmed typo can justify additional uncertain edits, while a
    // single uncertain word in ordinary prose keeps the original wording.
    const fixes = [...replacements.values()];
    const typedTypos = fixes.some(({ likelyTypo }) => likelyTypo);
    const multipleOmissions = fixes.filter(({ missingVowel }) => missingVowel).length > 1;
    return normalized.replace(tokens, (token, position: number) => {
      const fix = replacements.get(position);
      if (!fix) return token;
      return fix.likelyTypo || typedTypos || (fix.missingVowel && (multipleOmissions || queryTokens.length === 1))
        ? fix.word : token;
    });
  }
}
