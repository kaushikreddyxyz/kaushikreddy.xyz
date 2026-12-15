import { index, loadIndex, modelState, onSearchUpdate } from '../lib/search-engine';
import type { SearchMode } from '../lib/search-matching';
import {
  compactSearchUI, filterValues, grepOpts, modeBarHTML, searchMode, setMode,
  wireModeBar, type Chip,
} from './search-controls';
import { initPageFilters } from './search-page-filters';
import { renderPageHits, searchPageResults } from './search-page-results';
import { PatternSearch } from './pattern-search';
import { indexMessage, modelProgressMessage, NO_RESULTS, pageUnitHTML, setSearchMessage, type SearchMessage } from './search-presentation';
import { findSortOrder, sortRows, wireSortControls } from './sort-controls';

const RESULTS_PER_PAGE = 100;

function resultPageNumbers(current: number, total: number): number[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const start = Math.max(2, Math.min(current - 1, total - 4));
  return [1, start, start + 1, start + 2, start + 3, total];
}

function resultCountHTML(total: number, unit: 'page' | 'result', page: number): string {
  const start = (page - 1) * RESULTS_PER_PAGE + 1;
  const end = Math.min(page * RESULTS_PER_PAGE, total);
  const range = start === end ? String(end) : `${start}–${end}`;
  const count = total > RESULTS_PER_PAGE
    ? `<span class="sp-status-range">${range} <span class="sp-status-total">/ ${total}</span></span>`
    : String(total);
  const label = unit === 'page' ? pageUnitHTML(total) : total === 1 ? 'result' : 'results';
  return `${count} ${label}`;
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
  const patterns = new PatternSearch();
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
  let pageResultsMessage: SearchMessage | null = null;
  const paintPageMessage = () => {
    setSearchMessage(spMessage, pageResultsMessage ?? modelProgressMessage());
  };
  const showResultsMessage = (message: SearchMessage | null) => {
    pageResultsMessage = message;
    paintPageMessage();
  };

  let paginationHTML = '';
  const paintPagination = (total: number) => {
    spPagination.hidden = total <= 1;
    if (spPagination.hidden) return;
    const numbers = resultPageNumbers(resultPage, total);
    const html = numbers.map((page, i) => {
      const gap = i > 0 && page - numbers[i - 1] > 1 ? '<span class="ui-text" aria-hidden="true">…</span>' : '';
      const label = page === 1 ? 'First result page' : page === total ? 'Last result page' : `Result page ${page}`;
      return `${gap}<button type="button" class="kbar-mode" data-page="${page}" aria-label="${label}"${page === resultPage ? ' aria-current="page"' : ''}><span class="ui-text">${page}</span></button>`;
    }).join('');
    if (html !== paginationHTML) {
      spPagination.innerHTML = html;
      paginationHTML = html;
    }
  };

  // Reserve the widest count the index can produce at this breakpoint.
  // Query edits and ranking updates can then change the count in place.
  let indexedPageCount = 0;
  const measureResultCount = () => {
    if (!index) return;
    const mobile = narrowSearch.matches;
    const total = Math.max(2, mobile ? indexedPageCount : index.entries.length);
    const lastPage = Math.ceil(total / RESULTS_PER_PAGE);
    const widestPage = lastPage > 1 && total % RESULTS_PER_PAGE === 1 ? lastPage - 1 : lastPage;
    countMeasure.innerHTML = resultCountHTML(total, mobile ? 'page' : 'result', widestPage);
  };

  const resultSlice = <T>(rows: T[], unit: 'page' | 'result'): T[] => {
    const total = rows.length;
    const pageCount = Math.max(1, Math.ceil(total / RESULTS_PER_PAGE));
    // Keep a requested page number while the regex worker is still matching.
    if (pageResultsMessage?.kind !== 'loading') resultPage = Math.min(resultPage, pageCount);
    const start = (resultPage - 1) * RESULTS_PER_PAGE;
    const end = Math.min(total, start + RESULTS_PER_PAGE);
    const count = spResultsBar.hidden || (!total && pageResultsMessage?.kind === 'loading')
      ? '' : resultCountHTML(total, unit, resultPage);
    if (countValue.innerHTML !== count) countValue.innerHTML = count;
    paintPagination(pageCount);
    return rows.slice(start, end);
  };

  const placeResultCount = () => {
    const available = spResultsBar.getBoundingClientRect().width;
    if (!available || !countMeasure.textContent) return;
    const viewWidth = spView.getBoundingClientRect().width;
    const gap = parseFloat(getComputedStyle(spResultsBar).columnGap);
    const measuredWidth = countMeasure.getBoundingClientRect().width;
    const required = viewWidth + spOrders.getBoundingClientRect().width + measuredWidth + gap * (viewWidth ? 2 : 1);
    if (required <= available && spStatus.parentElement !== spResultsBar) {
      spView.before(spStatus);
    } else if (required > available && spStatus.parentElement !== spResultsFooter) {
      spPagination.before(spStatus);
    }
  };

  const paint = () => {
    if (!index) {
      showResultsMessage(indexMessage());
      return;
    }
    const { text, completingFilter } = filters.queryText();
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
    const results = searchPageResults(index.entries, { text, scopes, tags, completingFilter, grouped }, patterns, paint);
    filters.paintFacets(results.facetEntries);
    const toolbarWasHidden = spResultsBar.hidden;
    spResultsBar.hidden = searchMode === 'grep' && !text;
    showResultsMessage(results.message?.kind === 'empty' ? NO_RESULTS : results.message);
    const sorted = sortRows(results.rows, sortOrder, ({ entry }) => ({
      title: entry.t,
      heading: grouped ? null : entry.h,
      date: entry.d,
      length: grouped ? entry.w : entry.l ?? (entry.o.match(/\S+/g)?.length ?? 0),
    }));
    const shown = resultSlice(sorted, grouped ? 'page' : 'result');
    spResults.innerHTML = renderPageHits(shown, results.regexes, text, grouped, expandedExcerpts);
    // Place the count before the first populated frame can wrap the toolbar.
    if (toolbarWasHidden) placeResultCount();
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
    button.querySelector('.ui-text')!.textContent = expand ? 'Fewer excerpts' : button.dataset.moreLabel!;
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
  narrowSearch.addEventListener('change', () => {
    measureResultCount();
    placeResultCount();
  });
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
    indexedPageCount = new Set(index?.entries.map(entry => entry.u.split('#')[0])).size;
    measureResultCount();
    filters.measureFilterLabels();
    filters.updateSearchLayout();
    paint();
  });
  if (!compactSearchUI.matches) spInput.focus({ preventScroll: true });
  return paint;
}
