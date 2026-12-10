import { indexFacets } from '../lib/search-engine';
import { CAL_URL } from '../lib/site-actions.mjs';
import type { SearchMode } from '../lib/search-matching';

export let searchMode: SearchMode = 'smart';
try {
  // legacy 'keyword' folds into smart: smart already IS keyword ranking
  // until the model arrives, and blends it afterwards
  if (localStorage.getItem('search-mode') === 'grep') searchMode = 'grep';
} catch {}
export function setMode(m: SearchMode): void {
  searchMode = m;
  try {
    localStorage.setItem('search-mode', m);
  } catch {}
  paintModeBars();
}

export const grepOpts = { regex: false, case: false, word: false };

export function modeBarHTML(): string {
  return `<div class="kbar-modes">
    <span class="kbar-options" role="group" aria-label="Match" hidden>
      <button type="button" data-gopt="case" class="kbar-mode" aria-label="Match case" title="Match case">
        <span class="kbar-match-glyph" aria-hidden="true">Aa</span>
      </button>
      <button type="button" data-gopt="word" class="kbar-mode" aria-label="Whole words" title="Match whole words">
        <span class="kbar-match-glyph" aria-hidden="true">ab</span>
      </button>
      <button type="button" data-gopt="regex" class="kbar-mode" aria-label="Regex" title="Use a regular expression">
        <span class="kbar-match-glyph" aria-hidden="true">.*</span>
      </button>
    </span>
    <span class="kbar-mode-group" role="group" aria-label="Search mode">
      <button type="button" data-mode="smart" class="kbar-mode" title="Semantic search">Semantic</button>
      <button type="button" data-mode="grep" class="kbar-mode" title="Pattern search">Pattern</button>
    </span>
  </div>`;
}

function paintModeBars(): void {
  document.querySelectorAll<HTMLButtonElement>('.kbar-mode-group [data-mode]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.mode === searchMode));
  });
  document.querySelectorAll<HTMLElement>('.kbar-options').forEach((options) => {
    options.hidden = searchMode !== 'grep';
    options.querySelectorAll<HTMLButtonElement>('[data-gopt]').forEach((button) => {
      const key = button.dataset.gopt as keyof typeof grepOpts;
      button.setAttribute('aria-pressed', String(grepOpts[key]));
    });
  });
}

export function wireModeBar(container: HTMLElement, onChange: () => void): void {
  container.addEventListener('click', (e) => {
    const mb = (e.target as HTMLElement).closest('[data-mode]') as HTMLElement | null;
    const gb = (e.target as HTMLElement).closest('[data-gopt]') as HTMLElement | null;
    if (mb) setMode(mb.dataset.mode as SearchMode);
    else if (gb) {
      const k = gb.dataset.gopt as keyof typeof grepOpts;
      grepOpts[k] = !grepOpts[k];
      paintModeBars();
    } else return;
    onChange();
  });
  paintModeBars();
}

export const INTERNAL_SCOPES = ['blog', 'notes', 'research', 'now', 'home'];
// External destinations. `search` is present ONLY where the platform can
// scope a query to MY content — those URLs pin the author/user filter.
// Platforms without a usable scoped search (LinkedIn, Scholar, Cal) are
// profile-only: any typed query still lands on the profile.
export const EXTERNAL: Record<
  string,
  { name: string; profile: string; search?: (q: string) => string }
> = {
  x: {
    name: 'X',
    profile: 'https://x.com/kaushikreddyxyz',
    search: (q) => `https://x.com/search?q=${encodeURIComponent(`from:kaushikreddyxyz ${q}`)}`,
  },
  gh: {
    name: 'GitHub',
    profile: 'https://github.com/kaushikreddyxyz',
    search: (q) => `https://github.com/search?q=${encodeURIComponent(`user:kaushikreddyxyz ${q}`)}`,
  },
  lw: {
    name: 'LessWrong',
    profile: 'https://www.lesswrong.com/users/kaushikreddyxyz',
    // LW's search has no author URL param; including the handle in the
    // query text biases the author-indexed field to my posts.
    search: (q) =>
      `https://www.lesswrong.com/search?query=${encodeURIComponent(`${q} kaushikreddyxyz`)}`,
  },
  hf: {
    name: 'Hugging Face',
    profile: 'https://huggingface.co/kaushikreddyxyz',
    search: (q) =>
      `https://huggingface.co/models?author=kaushikreddyxyz&search=${encodeURIComponent(q)}`,
  },
  cal: {
    name: 'calendar',
    profile: CAL_URL,
  },
  scholar: {
    name: 'Google Scholar',
    profile: 'https://scholar.google.com/citations?user=GNC3dEkAAAAJ&hl=en',
  },
  in: {
    name: 'LinkedIn',
    profile: 'https://linkedin.com/in/kaushikreddyxyz',
  },
};

export interface Chip {
  kind: 'scope' | 'tag' | 'external';
  value: string;
}

export function hasChip(chips: Chip[], candidate: Chip): boolean {
  return chips.some((chip) => chip.kind === candidate.kind && chip.value === candidate.value);
}

// The trailing token, only if it looks like a filter being typed.
export function pendingToken(raw: string): string | null {
  if (/\s$/.test(raw)) return null;
  const last = raw.split(/\s+/).pop() || '';
  return last.startsWith('@') || last.startsWith('#') ? last : null;
}

export function isFilterCompletionKey(event: KeyboardEvent, field: HTMLInputElement, prefix: string | null): boolean {
  if (!prefix || event.shiftKey) return false;
  return event.key === 'Tab' || (
    event.key === ' ' &&
    prefix.length > 1 &&
    field.selectionStart === field.value.length &&
    field.selectionEnd === field.value.length
  );
}

// Phone keyboards can insert a space without sending a Space keydown.
export function wireSearchInput(
  field: HTMLInputElement,
  update: () => void,
  completeTypedSpace: (prefix: string) => boolean
): void {
  let literalSpace = false;
  field.addEventListener('keydown', (event) => {
    literalSpace = event.key === ' ' && event.shiftKey;
  });
  field.addEventListener('keyup', () => { literalSpace = false; });
  field.addEventListener('beforeinput', () => {
    if (field.selectionStart !== field.selectionEnd) literalSpace = true;
  });
  field.addEventListener('input', (inputEvent) => {
    const event = inputEvent as InputEvent;
    const keepLiteral = literalSpace;
    literalSpace = false;
    if (event.isComposing) return;
    if (!keepLiteral && event.inputType === 'insertText' && event.data === ' ' &&
        field.selectionStart === field.value.length && field.selectionEnd === field.value.length) {
      const prefix = pendingToken(field.value.slice(0, -1));
      if (prefix && prefix.length > 1 && completeTypedSpace(prefix)) return;
    }
    update();
  });
  field.addEventListener('compositionend', update);
}

export function filterSuggestions(pending: string): { chip: Chip; description: string }[] {
  const part = pending.slice(1).toLowerCase();
  if (pending.startsWith('@')) {
    return [
      ...INTERNAL_SCOPES.map((value) => ({
        chip: { kind: 'scope' as const, value },
        description: `Search ${value} only`,
      })),
      ...Object.entries(EXTERNAL).map(([value, destination]) => ({
        chip: { kind: 'external' as const, value },
        description: destination.search
          ? `Search my ${destination.name}`
          : `Open my ${destination.name}`,
      })),
    ].filter(({ chip }) => chip.value.startsWith(part));
  }
  return knownTags().filter((value) => value.startsWith(part)).map((value) => ({
    chip: { kind: 'tag', value },
    description: 'Filter by tag',
  }));
}

export function writeSearchMode(params: URLSearchParams): void {
  params.set('mode', searchMode === 'grep' ? 'pattern' : 'semantic');
  for (const [option, enabled] of Object.entries(grepOpts)) {
    if (searchMode === 'grep' && enabled) params.set(option, '1');
    else params.delete(option);
  }
}

// URL of the full-results page for the current query state.
export function seeAllUrl(text: string, scopes: string[], tags: string[]): string {
  const p = new URLSearchParams();
  if (text.trim()) p.set('q', text);
  if (scopes.length) p.set('in', scopes.join(','));
  if (tags.length) p.set('tags', tags.join(','));
  writeSearchMode(p);
  return `/search/?${p.toString()}`;
}

export function chipLabel(c: Chip): string {
  return c.kind === 'tag' ? `#${c.value}` : `@${c.value}`;
}

export function knownTags(): string[] {
  return indexFacets ? [...indexFacets.docsByTag.keys()].sort() : [];
}

export const compactSearchUI = matchMedia('(max-width: 640px), (pointer: coarse)');

export function filterValues(chips: Chip[]) {
  return {
    scopes: chips.filter((chip) => chip.kind === 'scope').map((chip) => chip.value),
    tags: chips.filter((chip) => chip.kind === 'tag').map((chip) => chip.value),
  };
}
