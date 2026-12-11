import { index, loadIndex, modelState, onSearchUpdate } from '../lib/search-engine';
import type { SearchMode } from '../lib/search-matching';
import {
  compactSearchUI, filterValues, grepOpts, modeBarHTML, searchMode, setMode,
  wireModeBar, writeSearchMode, type Chip,
} from './search-controls';
import { initPageFilters } from './search-page-filters';
import { renderPageHits, searchPageResults } from './search-page-results';
import { indexMessage, modelProgressMessage, pageUnitHTML, setSearchMessage, type SearchMessage } from './search-presentation';
import { findSortOrder, sortRows, wireSortControls } from './sort-controls';

const RESULTS_PER_PAGE = 100;

function resultPageNumbers(current: number, total: number): number[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const start = Math.max(2, Math.min(current - 1, total - 4));
  return [1, start, start + 1, start + 2, start + 3, total];
}

export function initSearchPage() {
  const root = document.getElementById('search-page');
  if (!root) return;
  const spInput = document.getElementById('sp-input') as HTMLInputElement;
  const spStatus = document.getElementById('sp-status')!;
  const countValue = document.getElementById('sp-count-value')!;
  const countMeasure = document.getElementById('sp-count-measure')!;
  const spMessage = document.getElementById('sp-message')!;
  const spResults = document.getElementById('sp-results')!;
  const spResultsBar = document.getElementById('sp-results-bar')!;
  const spResultsFooter = document.getElementById('sp-results-footer')!;
  const spOrders = document.getElementById('sp-orders')!;
  const spPagination = document.getElementById('sp-pagination')!;
  const spView = document.getElementById('sp-view')!;
  const viewButtons = [...spView.querySelectorAll<HTMLButtonElement>('[data-view]')];
  const sortControls = root.querySelector<HTMLElement>('[data-sort-controls]')!;
  const narrowSearch = matchMedia('(max-width: 560px)');
  const spModes = document.getElementById('sp-modes')!;
  const params = new URLSearchParams(location.search);
  const requestedPage = Number(params.get('page'));
  let resultPage = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  let resultContext: string | null = null;
  const expandedExcerpts = new Set<string>();
  const pageChips: Chip[] = [
    ...(params.get('in') || '').split(',').filter(Boolean).map(
      (s): Chip => ({ kind: 'scope', value: s })
    ),
    ...(params.get('tags') || '').split(',').filter(Boolean).map(
      (t): Chip => ({ kind: 'tag', value: t })
    ),
  ];
  const groupedByMode: Record<SearchMode, boolean> = { smart: true, grep: false };
  const usingGroupedView = () => narrowSearch.matches || groupedByMode[searchMode];
  const urlMode = params.get('mode');
  if (urlMode === 'pattern' || urlMode === 'grep' || urlMode === 'standard') {
    for (const option of Object.keys(grepOpts) as (keyof typeof grepOpts)[]) {
      grepOpts[option] = params.get(option) === '1';
    }
    setMode('grep');
  } else if (urlMode === 'smart' || urlMode === 'keyword' || urlMode === 'semantic' || urlMode === 'vector') {
    setMode('smart');
  }
  const requestedView = params.get('view');
  if (requestedView === 'grouped' || requestedView === 'flat') {
    groupedByMode[searchMode] = requestedView === 'grouped';
  }
  spInput.value = params.get('q') || '';
  let sortOrder = findSortOrder(params.get('sort'));
  const syncUrl = (text: string) => {
    const url = new URL(location.href);
    const p = url.searchParams;
    for (const key of ['q', 'in', 'tags', 'sort', 'view', 'page']) p.delete(key);
    if (text.trim()) p.set('q', text);
    const { scopes, tags } = filterValues(pageChips);
    if (scopes.length) p.set('in', scopes.join(','));
    if (tags.length) p.set('tags', tags.join(','));
    if (sortOrder) p.set('sort', sortOrder.key);
    const grouped = usingGroupedView();
    if (grouped !== (searchMode === 'smart')) p.set('view', grouped ? 'grouped' : 'flat');
    if (resultPage > 1) p.set('page', String(resultPage));
    writeSearchMode(p);
    if (url.href !== location.href) history.replaceState(null, '', url);
  };
  let pageResultsMessage: SearchMessage | null = null;
  const paintPageMessage = () => {
    setSearchMessage(spMessage, pageResultsMessage ?? modelProgressMessage());
  };
  const showResultsMessage = (message: SearchMessage | null) => {
    pageResultsMessage = message;
    paintPageMessage();
  };
  const clearResults = (message: SearchMessage | null) => {
    showResultsMessage(message);
    countValue.textContent = '';
    countMeasure.textContent = '';
    spResults.innerHTML = '';
    spPagination.hidden = true;
  };

  let paginationHTML = '';
  const paintPagination = (total: number) => {
    spPagination.hidden = total <= 1;
    if (spPagination.hidden) return;
    const numbers = resultPageNumbers(resultPage, total);
    const html = numbers.map((page, i) => {
      const gap = i > 0 && page - numbers[i - 1] > 1 ? '<span aria-hidden="true">…</span>' : '';
      const label = page === 1 ? 'First result page' : page === total ? 'Last result page' : `Result page ${page}`;
      return `${gap}<button type="button" class="kbar-mode" data-page="${page}" aria-label="${label}"${page === resultPage ? ' aria-current="page"' : ''}>${page}</button>`;
    }).join('');
    if (html !== paginationHTML) {
      spPagination.innerHTML = html;
      paginationHTML = html;
    }
  };

  const resultSlice = <T>(rows: T[], unit: 'page' | 'result', flatTotal = rows.length): T[] => {
    const total = rows.length;
    const pageCount = Math.max(1, Math.ceil(total / RESULTS_PER_PAGE));
    if (resultPage > pageCount) {
      resultPage = pageCount;
      syncUrl(spInput.value);
    }
    const start = (resultPage - 1) * RESULTS_PER_PAGE;
    const end = Math.min(total, start + RESULTS_PER_PAGE);
    const range = start + 1 === end ? String(end) : `${start + 1}–${end}`;
    const count = pageCount > 1 ? `<span class="sp-status-range">${range} <span class="sp-status-total">/ ${total}</span></span>` : String(total);
    const unitLabel = `${unit}${total === 1 ? '' : 's'}`;
    const unitHTML = unit === 'page' ? pageUnitHTML(total) : unitLabel;
    const countHTML = `${count} ${unitHTML}`;
    countValue.innerHTML = countHTML;
    if (narrowSearch.matches) {
      // Measure the toolbar wording even when the footer spells the unit out.
      countMeasure.innerHTML = countHTML;
    } else {
      // Use the widest real Flat count so switching views keeps the buttons steady.
      const lastRangeEnd = flatTotal % RESULTS_PER_PAGE === 1 ? flatTotal - 1 : flatTotal;
      const lastRangeStart = Math.floor((lastRangeEnd - 1) / RESULTS_PER_PAGE) * RESULTS_PER_PAGE + 1;
      countMeasure.textContent = flatTotal > RESULTS_PER_PAGE
        ? `${lastRangeStart}–${lastRangeEnd} / ${flatTotal} results`
        : `${flatTotal} result${flatTotal === 1 ? '' : 's'}`;
    }
    paintPagination(pageCount);
    return rows.slice(start, end);
  };

  const placeResultCount = () => {
    const available = spResultsBar.getBoundingClientRect().width;
    if (!available || !countValue.textContent) return;
    const viewWidth = spView.getBoundingClientRect().width;
    const gap = parseFloat(getComputedStyle(spResultsBar).columnGap);
    const measuredWidth = countMeasure.getBoundingClientRect().width;
    const countWidth = narrowSearch.matches ? measuredWidth : Math.max(spStatus.getBoundingClientRect().width, measuredWidth);
    const required = viewWidth + spOrders.getBoundingClientRect().width + countWidth + gap * (viewWidth ? 2 : 1);
    if (required <= available && spStatus.parentElement !== spResultsBar) {
      spView.before(spStatus);
    } else if (required > available && spStatus.parentElement !== spResultsFooter) {
      spPagination.before(spStatus);
    }
  };

  const paint = () => {
    if (!index) {
      clearResults(indexMessage());
      return;
    }
    const { typed, text, completingFilter } = filters.queryText();
    const { scopes, tags } = filterValues(pageChips);
    const grouped = usingGroupedView();
    const context = JSON.stringify([text, scopes, tags, searchMode, grouped, sortOrder?.key,
      searchMode === 'grep' ? grepOpts : null]);
    if (resultContext !== null && resultContext !== context) {
      resultPage = 1;
      expandedExcerpts.clear();
    }
    resultContext = context;
    for (const button of viewButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.view === (grouped ? 'grouped' : 'flat')));
    }
    syncUrl(typed);

    const results = searchPageResults(index.entries, { text, scopes, tags, completingFilter, grouped });
    filters.paintFacets(results.facetEntries);
    if (!results.rows.length) {
      clearResults(results.message);
      return;
    }
    showResultsMessage(results.message);
    const sorted = sortRows(results.rows, sortOrder, ({ entry }) => ({
      title: entry.t,
      heading: grouped ? null : entry.h,
      date: entry.d,
      length: grouped ? entry.w : entry.l ?? (entry.o.match(/\S+/g)?.length ?? 0),
    }));
    const shown = resultSlice(sorted, grouped ? 'page' : 'result', results.passageCount);
    const firstRows = !spResults.firstElementChild;
    spResults.innerHTML = renderPageHits(shown, results.regexes, text, grouped, expandedExcerpts);
    // Place the count before the first populated frame can wrap the toolbar.
    if (firstRows) placeResultCount();
  };

  const filters = initPageFilters(root, spInput, pageChips, narrowSearch, paint);

  spResults.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('.sp-excerpt-toggle');
    if (!button) return;
    const expand = button.getAttribute('aria-expanded') === 'false';
    const href = button.parentElement!.querySelector('a')!.getAttribute('href')!;
    if (expand) expandedExcerpts.add(href);
    else expandedExcerpts.delete(href);
    button.setAttribute('aria-expanded', String(expand));
    button.textContent = expand ? 'Fewer excerpts' : button.dataset.moreLabel!;
  });
  spPagination.addEventListener('click', (e) => {
    const button = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-page]');
    if (!button || button.getAttribute('aria-current') === 'page') return;
    resultPage = Number(button.dataset.page);
    paint();
    spResults.querySelector<HTMLAnchorElement>('a')?.focus({ preventScroll: true });
    spResultsBar.scrollIntoView({ block: 'start' });
  });
  for (const button of viewButtons) {
    button.addEventListener('click', () => {
      groupedByMode[searchMode] = button.dataset.view === 'grouped';
      paint();
    });
  }
  wireSortControls(sortControls, sortOrder, (order) => {
    sortOrder = order;
    paint();
  });
  spModes.innerHTML = modeBarHTML();
  wireModeBar(root, paint);

  const countObserver = new ResizeObserver(placeResultCount);
  for (const element of [spResultsBar, spView, spOrders, spStatus, countMeasure]) countObserver.observe(element);
  onSearchUpdate((event) => {
    if (event.kind !== 'model') {
      if (event.surface === 'page') paint();
    } else if (modelState === 'ready' || modelState === 'failed') {
      paint();
    } else {
      paintPageMessage();
    }
  });
  filters.updateSearchLayout();
  void loadIndex().then(() => {
    filters.measureFilterLabels();
    paint();
  });
  if (!compactSearchUI.matches) spInput.focus({ preventScroll: true });
  return paint;
}
