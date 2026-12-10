import { CHEVRON_RIGHT, I_EXTERNAL } from '../lib/icons';
import { formatPageCount } from '../lib/format';
import { indexLoadFailed, modelState } from '../lib/search-engine';
import type { Entry, Result } from '../lib/search-matching';
import { chipLabel, searchMode, type Chip } from './search-controls';

export function formatMatchCount(count: number): string {
  return `${count} ${count === 1 ? 'match' : 'matches'}`;
}

export function resultTitle(entry: Entry, heading = entry.h): string {
  return esc(entry.t) + (heading ? `<span class="kbar-crumb"> ${CHEVRON_RIGHT} ${esc(heading)}</span>` : '');
}

export function resultMeta(entry: Entry, indicators: string): string {
  const date = entry.d ? esc(entry.d) : '';
  if (!date && !indicators) return '';
  return `<span class="search-result-meta">
    ${date ? `<time class="search-result-date" datetime="${date}">${date}</time>` : ''}
    ${indicators ? `<span class="search-result-indicators">${indicators}</span>` : ''}
  </span>`;
}

export function markMatches(fragment: string, regexes: RegExp[]): string {
  if (!regexes.length) return esc(fragment);
  // single combined pass so a match can never land inside inserted tags
  const flags = regexes.some((r) => r.flags.includes('i')) ? 'gi' : 'g';
  let combined: RegExp;
  try {
    combined = new RegExp(regexes.map((r) => `(?:${r.source})`).join('|'), flags);
  } catch {
    return esc(fragment);
  }
  let out = '';
  let last = 0;
  for (const m of fragment.matchAll(combined)) {
    if (!m[0]) continue;
    const i = m.index ?? 0;
    out += esc(fragment.slice(last, i)) + '<mark>' + esc(m[0]) + '</mark>';
    last = i + m[0].length;
  }
  return out + esc(fragment.slice(last));
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function matchIndicator(pct: number | null): string {
  if (pct === null) return '';
  const label = `${pct}% share of relevance among scored results`;
  return `<span class="kbar-conf" role="img" aria-label="${label}" title="${label}">
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <circle class="ring-bg" cx="16" cy="16" r="13.5"></circle>
      <circle class="ring-fg" cx="16" cy="16" r="13.5" pathLength="100"
        stroke-dasharray="${pct} 100" transform="rotate(-90 16 16)"></circle>
      <text class="ring-num" x="16" y="16" text-anchor="middle" dominant-baseline="central">${pct}%</text>
    </svg>
  </span>`;
}

// The palette drops low shares. Full results keep every eligible row and
// calculate shares across the current page.
export function resultShares<T>(
  rows: T[],
  confidenceOf: (row: T) => number | null,
  dropLowShares = true,
  weightOf?: (row: T) => number | undefined
): { row: T; pct: number | null }[] {
  const confidence = rows.map(confidenceOf);
  const scored = rows.flatMap((row, i) => {
    const conf = confidence[i];
    return conf === null ? [] : [weightOf?.(row) ?? Math.exp(conf / 0.18)];
  });
  const sharesBeforePruning = shares(scored);
  const kept = dropLowShares
    ? shares(scored.filter((_, index) => sharesBeforePruning[index] > 1))
    : sharesBeforePruning;
  const visible: { row: T; pct: number | null }[] = [];
  let scoreIndex = 0;
  let shareIndex = 0;
  rows.forEach((row, index) => {
    if (confidence[index] === null) {
      visible.push({ row, pct: null });
      return;
    }
    const share = sharesBeforePruning[scoreIndex++];
    if (!dropLowShares || share > 1) visible.push({ row, pct: kept[shareIndex++] || null });
  });
  return visible;
}

// Distribute confidence across the shown results so the numbers sum to
// exactly 100 — "which of these should I click". Softmax over calibrated
// similarities: sharp when there's a clear winner, near-uniform when all
// results are equally (ir)relevant. Largest-remainder rounding keeps the
// sum at 100.
function shares(weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const raw = weights.map((weight) => (weight / sum) * 100);
  const floors = raw.map(Math.floor);
  let left = 100 - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((v, i) => ({ frac: v - floors[i], i }))
    .sort((a, b) => b.frac - a.frac);
  for (let k = 0; k < order.length && left > 0; k++, left--) floors[order[k].i]++;
  return floors;
}

export function pageCountHTML(count: number): string {
  return `<span class="item-count"><span aria-hidden="true">${count}</span><span class="visually-hidden">${formatPageCount(count)}</span></span>`;
}

export function pageCountHeading(label: string): string {
  return `<span title="${esc(label)}"><span aria-hidden="true">#</span><span class="visually-hidden">${esc(label)}</span></span>`;
}

export function pageUnitHTML(count: number): string {
  const label = count === 1 ? 'page' : 'pages';
  return `<span class="sp-page-unit">${label}</span><abbr class="sp-short-page-unit" title="${label}" aria-label="${label}">pg.</abbr>`;
}

export function chipHTML(chip: Chip, index: number): string {
  const label = esc(chipLabel(chip));
  const arrow = chip.kind === 'external' ? ` ${I_EXTERNAL}` : '';
  return `<span class="filter-chip kbar-chip ruled-highlight"><span>${label}${arrow}</span><button type="button" data-chip="${index}" aria-label="Remove ${label}">×</button></span>`;
}

export interface SearchMessage {
  kind: 'empty' | 'weak' | 'error' | 'loading';
  text: string;
}

export const INVALID_REGEX: SearchMessage = {
  kind: 'error',
  text: 'Invalid regular expression. Edit the pattern or turn off Regex.',
};

export function setSearchMessage(element: HTMLElement, message: SearchMessage | null): void {
  const text = message?.text ?? '';
  if (element.textContent !== text) element.textContent = text;
  if (message) element.dataset.kind = message.kind;
  else delete element.dataset.kind;
  element.hidden = message === null;
}

export function indexMessage(): SearchMessage {
  return indexLoadFailed
    ? { kind: 'error', text: 'Search could not load. Reload the page to try again.' }
    : { kind: 'loading', text: 'Loading search…' };
}

export function noResults(text: string): SearchMessage {
  return {
    kind: 'empty',
    text: text ? 'No results.' : 'No results with these filters.',
  };
}

export function semanticMessage(results: Result[], text: string): SearchMessage | null {
  if (!results.length) {
    if (text && searchMode === 'smart' && modelState === 'loading')
      return { kind: 'loading', text: 'Looking for results…' };
    return noResults(text);
  }
  const confidence = results[0].conf;
  if (confidence === null) return null;
  if (confidence < 0.22) return noResults(text);
  return confidence < 0.35
    ? { kind: 'weak', text: 'Showing possibly related results.' }
    : null;
}

export function modelProgressMessage(): SearchMessage | null {
  if (searchMode !== 'smart' || modelState !== 'loading') return null;
  return { kind: 'loading', text: 'Improving results…' };
}
