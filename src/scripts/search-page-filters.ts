import { indexFacets } from '../lib/search-engine';
import { collectFacetPages, type Entry } from '../lib/search-matching';
import {
  chipLabel, filterSuggestions, hasChip, INTERNAL_SCOPES, isFilterCompletionKey,
  pendingToken, wireSearchInput, type Chip,
} from './search-controls';
import { chipHTML, esc, pageCountHeading, pageCountHTML, pageUnitHTML } from './search-presentation';

function sidebarValues(catalog: Map<string, Set<string>> | undefined, extra: string[]): string[] {
  const indexed = [...(catalog ?? [])]
    .sort((a, b) => b[1].size - a[1].size)
    .map(([value]) => value);
  return [...new Set([...indexed, ...extra])];
}

function sidebarGroup(kind: 'scope' | 'tag', values: string[]): string {
  const isTag = kind === 'tag';
  const buttons = values.map(value =>
    `<button type="button" class="sp-facet" aria-pressed="false"
      id="sp-facet-${kind}-${esc(encodeURIComponent(value))}" data-kind="${kind}" data-value="${esc(value)}">
      <span>${isTag ? '#' : ''}${esc(value)}</span>${pageCountHTML(0)}</button>`
  ).join('');
  const heading = `<p class="count-heading"><button type="button" class="sp-facet-label" data-filter-prefix="${isTag ? '#' : '@'}"
    aria-label="Filter by ${isTag ? 'tag' : 'section'}"><span class="ui-text">${isTag ? 'Tags' : 'Section'}</span></button>${pageCountHeading('Matching pages')}</p>`;
  return `<div class="sp-facet-group" data-facet-group="${kind}" role="group" aria-label="${isTag ? 'Tags' : 'Sections'}">${heading}${buttons}</div>`;
}

// The sidebar and the in-field combobox share chips, but have different focus behavior.
export function initPageFilters(root: HTMLElement, spInput: HTMLInputElement, pageChips: Chip[], narrowSearch: MediaQueryList, paint: () => void) {
  const spChips = document.getElementById('sp-chips')!;
  const spFacets = document.getElementById('sp-facets')!;
  const facetList = document.getElementById('sp-facet-list')!;
  const railMeasure = root.querySelector<HTMLElement>('.sp-rail-measure')!;
  const measureRow = railMeasure.querySelector<HTMLElement>('.sp-facet')!;
  const measureCount = measureRow.querySelector<HTMLElement>('.sp-measure-count')!;
  let inlineFilters = narrowSearch.matches;
  const inputRow = document.getElementById('sp-inputrow')!;
  const widePlaceholder = spInput.placeholder;

  const tokenAtCaret = () => {
    const caret = spInput.selectionStart;
    if (caret === null || spInput.selectionEnd !== caret) return null;
    const value = spInput.value;
    const prefix = pendingToken(value.slice(0, caret));
    if (!prefix) return null;
    const start = caret - prefix.length;
    const end = caret + (value.slice(caret).match(/^\S*/)?.[0].length ?? 0);
    return { prefix, start, end };
  };

  const matchingFilters = (prefix: string) => filterSuggestions(prefix)
    .map(({ chip }) => chip)
    .filter(({ kind }) => kind !== 'external');
  const availableFilters = (prefix: string) =>
    matchingFilters(prefix).filter((chip) => !hasChip(pageChips, chip));

  const facetButtons = () => [...spFacets.querySelectorAll<HTMLButtonElement>('.sp-facet.prefix-match')];
  const facetLabel = (button: HTMLButtonElement) => (button.dataset.kind === 'scope' ? '@' : '#') + button.dataset.value;
  let facetCursor: string | undefined;
  spInput.setAttribute('aria-controls', spFacets.id);

  const markFacetCursor = (button?: HTMLButtonElement) => {
    const previous = spFacets.querySelector('.filter-cursor');
    previous?.classList.remove('filter-cursor');
    if (inlineFilters) previous?.setAttribute('aria-selected', 'false');
    facetCursor = button ? facetLabel(button) : undefined;
    if (button) {
      button.classList.add('filter-cursor');
      if (inlineFilters) button.setAttribute('aria-selected', 'true');
      spInput.setAttribute('aria-activedescendant', button.id);
    } else {
      spInput.removeAttribute('aria-activedescendant');
    }
  };

  const chosenFilter = (prefix: string) => {
    const matches = availableFilters(prefix);
    const preferred = facetCursor ?? prefix.toLowerCase();
    return matches.find((chip) => chipLabel(chip) === preferred) ?? matches[0];
  };

  const removeToken = ({ start, end }: NonNullable<ReturnType<typeof tokenAtCaret>>) => {
    const before = spInput.value.slice(0, start);
    spInput.value = before + spInput.value.slice(end).trimStart();
    spInput.setSelectionRange(before.length, before.length);
  };

  let sidebarHTML = '';
  let renderedSidebar: string | undefined;
  // Build and measure the roster from the index. Only counts depend on the query.
  const measureFilterLabels = () => {
    const sections = sidebarValues(indexFacets?.docsBySection, [
      ...INTERNAL_SCOPES,
      ...pageChips.filter(chip => chip.kind === 'scope').map(chip => chip.value),
    ]);
    const tags = sidebarValues(indexFacets?.docsByTag,
      pageChips.filter(chip => chip.kind === 'tag').map(chip => chip.value));
    sidebarHTML = indexFacets ? sidebarGroup('scope', sections) + sidebarGroup('tag', tags) : '';
    measureRow.querySelector('.sp-measure-labels')!.innerHTML = [...sections, ...tags.map(tag => '#' + tag)]
      .map((label) => `<span>${esc(label)}</span>`).join('');
    let largest = 0;
    if (indexFacets) {
      for (const counts of [indexFacets.docsBySection, indexFacets.docsByTag]) {
        for (const pages of counts.values()) largest = Math.max(largest, pages.size);
      }
    }
    measureCount.querySelector('[data-largest-count]')!.textContent = String(largest);
  };
  const paintChips = () => {
    spChips.innerHTML = pageChips.map(chipHTML).join('');
    measureFilterLabels();
  };

  // Typing a filter prefix reuses the latest result counts.
  let facetResults: Entry[] = [];
  let filterPrefix = '';
  let dismissedPrefix = '';
  let suggestionKey: string | undefined;

  const paintFacets = (results = facetResults) => {
    facetResults = results;
    const focused = facetList.contains(document.activeElement)
      ? (document.activeElement as HTMLButtonElement).dataset
      : null;
    const { docsBySection, docsByTag } = collectFacetPages(results);
    const token = tokenAtCaret();
    const matches = token ? availableFilters(token.prefix) : [];
    const matchingLabels = new Set(matches.map(chipLabel));
    const nextPrefix = token && matchingLabels.size ? token.prefix : '';
    if (filterPrefix !== nextPrefix) dismissedPrefix = '';
    filterPrefix = nextPrefix;
    const editingPrefix = token && token.prefix !== dismissedPrefix ? token.prefix[0] : '';
    root.toggleAttribute('data-section-active', editingPrefix === '@' || pageChips.some((chip) => chip.kind === 'scope'));
    root.toggleAttribute('data-tag-active', editingPrefix === '#' || pageChips.some((chip) => chip.kind === 'tag'));
    const candidate = token && document.activeElement === spInput ? chosenFilter(token.prefix) : undefined;
    if (inlineFilters) {
      renderedSidebar = undefined;
      const show = Boolean(candidate && filterPrefix !== dismissedPrefix);
      const suggestions = show ? matches : [];
      const key = JSON.stringify(suggestions);
      // A later ranking pass can update counts while a finger is on a suggestion.
      if (key !== suggestionKey) {
        suggestionKey = key;
        facetList.innerHTML = suggestions.map((chip) =>
          `<button class="sp-facet prefix-match" type="button" role="option" tabindex="-1" aria-selected="false"
          id="sp-facet-${chip.kind}-${esc(encodeURIComponent(chip.value))}" data-kind="${chip.kind}" data-value="${esc(chip.value)}">
          <span>${esc(chipLabel(chip))}</span><span class="item-count"></span></button>`
        ).join('');
      }
      for (const button of facetButtons()) {
        const { kind, value } = button.dataset;
        const pages = (kind === 'scope' ? docsBySection : docsByTag).get(value!)?.size ?? 0;
        const count = button.querySelector<HTMLElement>('.item-count')!;
        if (count.dataset.pages !== String(pages)) {
          count.dataset.pages = String(pages);
          count.innerHTML = `${pages} ${pageUnitHTML(pages)}`;
        }
      }
      spFacets.hidden = !show;
      spInput.setAttribute('aria-expanded', String(show));
    } else {
      suggestionKey = undefined;
      if (renderedSidebar !== sidebarHTML) {
        facetList.innerHTML = sidebarHTML;
        renderedSidebar = sidebarHTML;
      }
      spFacets.hidden = !sidebarHTML;
      const selected = new Set(pageChips.map(chipLabel));
      for (const button of facetList.querySelectorAll<HTMLButtonElement>('.sp-facet')) {
        const label = facetLabel(button);
        const active = selected.has(label);
        button.classList.toggle('active', active);
        button.classList.toggle('prefix-match', matchingLabels.has(label));
        button.setAttribute('aria-pressed', String(active));
        const { kind, value } = button.dataset;
        const pages = (kind === 'scope' ? docsBySection : docsByTag).get(value!)?.size ?? 0;
        if (button.dataset.pages !== String(pages)) {
          button.lastElementChild!.outerHTML = pageCountHTML(pages);
          button.dataset.pages = String(pages);
        }
      }
      if (focused && !facetList.contains(document.activeElement)) {
        const next = Array.from(spFacets.querySelectorAll<HTMLButtonElement>('button'))
          .find((button) => focused.filterPrefix
            ? button.dataset.filterPrefix === focused.filterPrefix
            : button.dataset.kind === focused.kind && button.dataset.value === focused.value);
        if (next?.getClientRects().length) next.focus({ preventScroll: true });
        else spInput.focus({ preventScroll: true });
      }
    }
    markFacetCursor(candidate
      ? facetButtons().find((button) => facetLabel(button) === chipLabel(candidate))
      : undefined);
  };

  let debounce: ReturnType<typeof setTimeout>;
  spChips.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('[data-chip]') as HTMLElement | null;
    if (btn) {
      pageChips.splice(Number(btn.dataset.chip), 1);
      paintChips();
      paint();
      spInput.focus();
    }
  });
  root.addEventListener('mousedown', (event) => {
    if (inlineFilters && !spFacets.hidden && (event.target as HTMLElement).closest('a,button')) {
      // Collapsing the inline list on mouse-down would move the click target.
      event.preventDefault();
    }
  });
  root.addEventListener('click', (event) => {
    const control = (event.target as HTMLElement).closest<HTMLElement>('a,button');
    if (inlineFilters && !spFacets.hidden && control && !control.matches('[role="option"],[data-filter-prefix]')) {
      control.focus({ preventScroll: true });
    }
  });
  spFacets.addEventListener('pointermove', (e) => {
    if (document.activeElement !== spInput) return;
    const button = (e.target as HTMLElement).closest<HTMLButtonElement>('.sp-facet.prefix-match');
    if (button && facetLabel(button) !== facetCursor) markFacetCursor(button);
  });
  spFacets.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('.sp-facet') as HTMLElement | null;
    if (!btn) return;
    const kind = btn.dataset.kind as 'scope' | 'tag';
    const value = btn.dataset.value!;
    const token = tokenAtCaret();
    if (inlineFilters) {
      commitFilter(token, { kind, value });
      return;
    }
    if (btn.classList.contains('prefix-match') && token) removeToken(token);
    const at = pageChips.findIndex((c) => c.kind === kind && c.value === value);
    if (at !== -1) pageChips.splice(at, 1);
    else pageChips.push({ kind, value });
    clearTimeout(debounce);
    paintChips();
    paint();
  });

  const commitFilter = (token = tokenAtCaret(), selected?: Chip): boolean => {
    if (!token || (inlineFilters && dismissedPrefix === token.prefix)) return false;
    const chip = selected ?? chosenFilter(token.prefix);
    if (!chip) return false;
    if (!hasChip(pageChips, chip)) {
      pageChips.push(chip);
    }
    removeToken(token);
    clearTimeout(debounce);
    paintChips();
    paint();
    return true;
  };

  spInput.addEventListener('click', () => paintFacets());
  spInput.addEventListener('focus', () => {
    dismissedPrefix = '';
    paintFacets();
  });
  spInput.addEventListener('blur', () => {
    markFacetCursor();
    if (inlineFilters) {
      spFacets.hidden = true;
      spInput.setAttribute('aria-expanded', 'false');
    }
  });
  const schedulePageSearch = () => {
    paintFacets();
    clearTimeout(debounce);
    debounce = setTimeout(paint, 120);
  };
  root.addEventListener('click', (event) => {
    const prefix = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-filter-prefix]')?.dataset.filterPrefix;
    if (!prefix) return;
    const token = tokenAtCaret();
    const end = spInput.value.length;
    const gap = !token && /\S$/.test(spInput.value) ? ' ' : '';
    spInput.setRangeText(gap + prefix, token?.start ?? end, token?.end ?? end, 'end');
    facetCursor = undefined;
    dismissedPrefix = '';
    spInput.focus({ preventScroll: true });
    schedulePageSearch();
  });
  wireSearchInput(spInput, () => {
    facetCursor = undefined;
    schedulePageSearch();
  }, (prefix) => {
    const end = spInput.value.length;
    return commitFilter({ prefix, start: end - 1 - prefix.length, end });
  });
  spInput.addEventListener('keyup', (e) => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) schedulePageSearch();
  });
  spInput.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const prefix = tokenAtCaret()?.prefix ?? null;
    if (inlineFilters && prefix && e.key === 'Escape' && !spFacets.hidden) {
      e.preventDefault();
      dismissedPrefix = prefix;
      paintFacets();
      return;
    }
    if (prefix && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      if (inlineFilters && spFacets.hidden) {
        dismissedPrefix = '';
        paintFacets();
      }
      const buttons = facetButtons();
      const chip = chosenFilter(prefix);
      if (buttons.length && chip) {
        const i = buttons.findIndex((button) => facetLabel(button) === chipLabel(chip));
        const step = e.key === 'ArrowDown' ? 1 : -1;
        const next = buttons[i < 0
          ? (step > 0 ? 0 : buttons.length - 1)
          : (i + step + buttons.length) % buttons.length];
        e.preventDefault();
        markFacetCursor(next);
        next.scrollIntoView({ block: 'nearest' });
        return;
      }
    }
    if (e.key === 'Enter') {
      if (commitFilter()) e.preventDefault();
      else {
        clearTimeout(debounce);
        paint();
      }
    } else if (isFilterCompletionKey(e, spInput, prefix)) {
      if (commitFilter()) e.preventDefault();
    } else if (
      e.key === 'Backspace' &&
      spInput.selectionStart === 0 &&
      spInput.selectionEnd === 0 &&
      pageChips.length
    ) {
      e.preventDefault();
      pageChips.pop();
      paintChips();
      paint();
    }
  });

  let layoutKey = '';
  const updateSearchLayout = () => {
    const available = railMeasure.getBoundingClientRect().width;
    const required = measureRow.getBoundingClientRect().width;
    inlineFilters = narrowSearch.matches || required > available;
    if (!inlineFilters) {
      spFacets.style.setProperty('--sp-rail-content-width', `${Math.ceil(required)}px`);
      spFacets.style.setProperty('--facet-count-column', `${measureCount.getBoundingClientRect().width}px`);
    }
    const key = `${narrowSearch.matches}/${inlineFilters}`;
    if (key === layoutKey) return;
    layoutKey = key;
    root.toggleAttribute('data-filter-suggestions', inlineFilters);
    dismissedPrefix = '';
    spInput.placeholder = inlineFilters ? 'Search' : widePlaceholder;
    if (inlineFilters) {
      if (inputRow.nextElementSibling !== spFacets) inputRow.after(spFacets);
      spFacets.setAttribute('role', 'listbox');
      spFacets.setAttribute('aria-label', 'Filter suggestions');
      spInput.setAttribute('role', 'combobox');
      spInput.setAttribute('aria-autocomplete', 'list');
      spInput.setAttribute('aria-expanded', 'false');
    } else {
      const layout = root.querySelector('.sp-layout')!;
      if (spFacets.parentElement !== layout) layout.prepend(spFacets);
      spFacets.removeAttribute('role');
      spFacets.setAttribute('aria-label', 'Filters');
      spInput.removeAttribute('role');
      spInput.removeAttribute('aria-autocomplete');
      spInput.removeAttribute('aria-expanded');
    }
    paint();
  };
  const railObserver = new ResizeObserver(updateSearchLayout);
  railObserver.observe(railMeasure);
  railObserver.observe(measureRow);
  railObserver.observe(measureCount);

  narrowSearch.addEventListener('change', updateSearchLayout);
  paintChips();

  function queryText() {
    const typed = spInput.value;
    const pending = tokenAtCaret();
    // As in the palette, a recognized filter in progress is separate from query text.
    const completingFilter = pending !== null &&
      (matchingFilters(pending.prefix).length > 0 || pending.prefix.length === 1);
    const text = completingFilter
      ? (typed.slice(0, pending.start) + typed.slice(pending.end)).trim()
      : typed.trim();
    return { text, completingFilter };
  }

  return { queryText, paintFacets, updateSearchLayout, measureFilterLabels };
}
