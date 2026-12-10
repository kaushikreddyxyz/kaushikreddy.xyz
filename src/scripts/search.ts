// Cmd/Ctrl+K (or "/") search palette.
//
// Filters are committed chips (Zen-browser style): typing "@" or "#"
// offers completions, and only a SELECTED completion becomes a chip
// that stratifies the search — otherwise @/# text is treated as plain
// text. Backspace at the start of the input removes the last chip.
import {
  index, indexFacets, loadIndex, modelProgress, modelState, onSearchUpdate, RERANK_DEPTH, smartResults,
} from '../lib/search-engine';
import {
  buildGrepRegex, excerptsOf, filteredEntries, patternHits, patternText, termRegexes, terms, type SearchMode,
} from '../lib/search-matching';
import {
  chipLabel, compactSearchUI, EXTERNAL, filterSuggestions, filterValues, grepOpts, hasChip, isFilterCompletionKey,
  modeBarHTML, pendingToken, searchMode, seeAllUrl, setMode, wireModeBar, wireSearchInput, type Chip,
} from './search-controls';
import { initSearchPage } from './search-page';
import { createPaletteCommands } from './palette-commands';
import {
  chipHTML, esc, formatMatchCount, indexMessage, INVALID_REGEX, markMatches, matchIndicator,
  modelProgressMessage, noResults, pageCountHeading, pageCountHTML, resultMeta, resultShares,
  resultTitle, semanticMessage, setSearchMessage, type SearchMessage,
} from './search-presentation';
import { ARROW_UP as K_UP, ARROW_DOWN as K_DOWN } from './sort-controls';

// Palette icons, embedded verbatim from their sources: link-external is a
// VS Code codicon; keycap glyphs are Lucide (corner-down-left, arrow-up,
// arrow-down, arrow-right-to-line) — stroke icons read better at keycap
// size than filled ones.
const I_EXTERNAL =
  '<svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M15 9.5V12.5C15 13.879 13.879 15 12.5 15H3.5C2.121 15 1 13.879 1 12.5V3.5C1 2.121 2.121 1 3.5 1H6.5C6.776 1 7 1.224 7 1.5C7 1.776 6.776 2 6.5 2H3.5C2.673 2 2 2.673 2 3.5V12.5C2 13.327 2.673 14 3.5 14H12.5C13.327 14 14 13.327 14 12.5V9.5C14 9.224 14.224 9 14.5 9C14.776 9 15 9.224 15 9.5ZM14.5 1H9.5C9.224 1 9 1.224 9 1.5C9 1.776 9.224 2 9.5 2H13.293L9.147 6.146C8.952 6.341 8.952 6.658 9.147 6.853C9.245 6.951 9.373 6.999 9.501 6.999C9.629 6.999 9.757 6.95 9.855 6.853L14.001 2.707V6.5C14.001 6.776 14.225 7 14.501 7C14.777 7 15.001 6.776 15.001 6.5V1.5C15.001 1.224 14.777 1 14.501 1H14.5Z"/></svg>';
const K_RETURN =
  '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 4v7a4 4 0 0 1-4 4H4"/><path d="m9 10-5 5 5 5"/></svg>';
const K_TAB =
  '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 12H3"/><path d="m11 18 6-6-6-6"/><path d="M21 5v14"/></svg>';

// A keycap: fixed rounded square, flex-centered so glyphs LOOK centered.
function key(glyph: string): string {
  return `<kbd class="kbar-key">${glyph}</kbd>`;
}

let chips: Chip[] = [];

function addChip(chip: Chip): void {
  if (chip.kind === 'external') chips = chips.filter((c) => c.kind !== 'external');
  if (!hasChip(chips, chip)) chips.push(chip);
}

// ── UI ──

// Empty-state shortcuts fill the input with a filter or command prefix.
const MACROS = [
  { sigil: '@', d: 'Search a section or profile' },
  { sigil: '#', d: 'Filter by tag' },
  { sigil: '/', d: 'Browse commands' },
];

type Row =
  | { kind: 'nav'; u: string }
  | { kind: 'external'; url: string }
  | { kind: 'commit'; chip: Chip }
  | { kind: 'run'; run: () => void; keep?: boolean; command?: string };

const commands = createPaletteCommands(switchPaletteMode);

let overlay: HTMLDivElement | null = null;
let palette: HTMLDivElement;
let input: HTMLInputElement;
let list: HTMLUListElement;
let modeBar: HTMLDivElement;
let commandBar: HTMLDivElement;
let fullSearchLink: HTMLAnchorElement;
let enterHint: HTMLElement;
let escapeHint: HTMLElement;
let paletteMessage: HTMLParagraphElement;
let paletteResultsMessage: SearchMessage | null = null;
let progressEl: HTMLDivElement;
let chipsEl: HTMLSpanElement;
let open = false;
let active = 0;
let current: Row[] = [];
let renderedQuery = '';
let previousFocus: HTMLElement | null = null;
let previousOverflow = '';
// An unfinished search comes back selected. Command input is tracked separately.
let lastQuery = '';
let paletteChangedMode = false;
function setPaletteView(view: 'search' | 'commands'): void {
  if (palette.dataset.view === view) return;
  const commands = view === 'commands';
  palette.dataset.view = view;
  modeBar.hidden = commands;
  chipsEl.hidden = commands;
  commandBar.hidden = !commands;
  fullSearchLink.hidden = commands;
  progressEl.hidden = commands;
  input.setAttribute('aria-label', commands ? 'Filter commands' : 'Search');
  list.setAttribute('aria-label', commands ? 'Command results' : 'Search results');
  enterHint.textContent = commands ? 'Run' : 'Open';
  escapeHint.textContent = commands ? 'Back' : 'Close';
}

function returnToSearch(): void {
  input.value = lastQuery;
  render();
  input.focus();
  if (input.value) input.select();
}

function switchPaletteMode(m: SearchMode): void {
  paletteChangedMode ||= m !== searchMode;
  setMode(m);
  returnToSearch();
}

function renderChips(): void {
  chipsEl.innerHTML = chips.map(chipHTML).join('');
}

function buildUI(): void {
  if (overlay) return;
  overlay = document.createElement('div');
  overlay.className = 'kbar-overlay';
  overlay.innerHTML = `
    <div class="kbar" role="dialog" aria-modal="true" aria-label="Search and commands">
      <div class="kbar-progress"><span></span></div>
      <div class="kbar-inputrow">
        <div class="kbar-query">
          <span class="kbar-chiprow"></span>
          <input class="kbar-input" type="text" autocomplete="off" autocapitalize="none"
                 enterkeyhint="search" spellcheck="false"
                 placeholder="Search, or type @, #, or /" aria-label="Search"
                 role="combobox" aria-autocomplete="list" aria-expanded="false"
                 aria-controls="kbar-results" />
        </div>
        ${modeBarHTML()}
      </div>
      <button type="button" class="kbar-close" aria-label="Close search">
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m18 6-12 12M6 6l12 12"/></svg>
      </button>
      <div class="kbar-commandbar" hidden>Commands</div>
      <p class="search-message" role="status" hidden></p>
      <ul class="kbar-results" id="kbar-results" role="listbox" aria-label="Search results"></ul>
      <div class="kbar-footer">
        <div class="kbar-hints">
          <span class="kbar-row-hint">Select ${key(K_UP)}${key(K_DOWN)}</span>
          <span class="kbar-row-hint"><span class="kbar-hint-enter">Open</span> ${key(K_RETURN)}</span>
          <span class="kbar-row-hint">Complete ${key(K_TAB)}</span>
          <span><span class="kbar-hint-escape">Close</span> ${key('esc')}</span>
        </div>
        <a class="kbar-full-search" href="/search/">Full search <span aria-hidden="true">→</span></a>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  palette = overlay.querySelector('.kbar')!;
  input = overlay.querySelector('.kbar-input')!;
  list = overlay.querySelector('.kbar-results')!;
  modeBar = overlay.querySelector('.kbar-modes')!;
  commandBar = overlay.querySelector('.kbar-commandbar')!;
  fullSearchLink = overlay.querySelector('.kbar-full-search')!;
  enterHint = overlay.querySelector('.kbar-hint-enter')!;
  escapeHint = overlay.querySelector('.kbar-hint-escape')!;
  paletteMessage = overlay.querySelector('.search-message')!;
  progressEl = overlay.querySelector('.kbar-progress')!;
  chipsEl = overlay.querySelector('.kbar-chiprow')!;

  overlay.querySelector('.kbar-close')!.addEventListener('click', closePalette);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closePalette();
  });
  wireModeBar(modeBar, () => {
    paletteChangedMode = true;
    render();
  });
  chipsEl.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('[data-chip]') as HTMLElement | null;
    if (btn) {
      chips.splice(Number(btn.dataset.chip), 1);
      renderChips();
      render();
      input.focus();
    }
  });
  const completeFilter = (exact: string | null, spaceInserted = false) => {
    const selected = current[active];
    const row = selected?.kind === 'commit' ? selected : current.find((candidate) =>
      candidate.kind === 'commit' && chipLabel(candidate.chip) === exact?.toLowerCase());
    if (!row) return false;
    if (spaceInserted) input.value = input.value.slice(0, -1);
    activateRow(row, false);
    return true;
  };
  wireSearchInput(input, render, (prefix) => completeFilter(prefix, true));

  const rowIndex = (e: MouseEvent): number => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('[role="option"]');
    return row ? Number(row.id.slice('kbar-opt-'.length)) : -1;
  };
  list.addEventListener('mousemove', (e) => {
    const i = rowIndex(e);
    if (i < 0 || i === active) return;
    active = i;
    paintActive();
  });
  list.addEventListener('mousedown', (e) => {
    if (rowIndex(e) >= 0) e.preventDefault();
  });
  list.addEventListener('click', (e) => {
    const row = current[rowIndex(e)];
    if (row) activateRow(row, e.metaKey || e.ctrlKey);
  });

  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const selected = current[active];
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && current.length) {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      active = active < 0
        ? (step > 0 ? 0 : current.length - 1)
        : (active + step + current.length) % current.length;
      paintActive(true);
    } else if (e.key === 'Enter' && selected) {
      e.preventDefault();
      activateRow(selected, e.metaKey || e.ctrlKey);
    } else if (isFilterCompletionKey(e, input, pendingToken(input.value))) {
      if (completeFilter(e.key === ' ' ? pendingToken(input.value) : null)) e.preventDefault();
    } else if (
      e.key === 'Tab' &&
      !e.shiftKey &&
      selected?.kind === 'run' &&
      selected.command &&
      input.value.trim() !== selected.command
    ) {
      e.preventDefault();
      input.value = selected.command;
      render();
    } else if (
      e.key === 'Backspace' &&
      input.selectionStart === 0 &&
      input.selectionEnd === 0 &&
      chips.length &&
      palette.dataset.view !== 'commands'
    ) {
      e.preventDefault();
      chips.pop();
      renderChips();
      render();
    }
  });

  overlay.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || e.defaultPrevented) return;
    const focusable = Array.from(overlay!.querySelectorAll<HTMLElement>(
      'input, button:not(:disabled), a[href]'
    )).filter((el) => !el.closest('[hidden]'));
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && e.target === first) {
      e.preventDefault();
      last?.focus();
    } else if (!e.shiftKey && e.target === last) {
      e.preventDefault();
      first?.focus();
    }
  });
}

function activateRow(row: Row, newTab: boolean): void {
  if (row.kind === 'run') {
    row.run();
    if (!row.keep) closePalette();
    return;
  }
  if (row.kind === 'commit') {
    addChip(row.chip);
    const pending = pendingToken(input.value);
    if (pending) input.value = input.value.slice(0, -pending.length);
    renderChips();
    render();
    input.focus();
    return;
  }
  if (row.kind === 'external') {
    window.open(row.url, '_blank', 'noopener');
    lastQuery = '';
    chips = [];
    closePalette();
    return;
  }
  try {
    sessionStorage.setItem('kbar-flash', row.u);
  } catch {}
  lastQuery = '';
  chips = [];
  if (newTab) window.open(row.u, '_blank', 'noopener');
  else {
    const [path] = row.u.split('#');
    location.assign(row.u);
    if (path === location.pathname) flashTarget(row.u);
  }
  closePalette();
}

function paintActive(scroll = false): void {
  const selected = list.querySelector<HTMLElement>(`#kbar-opt-${active}`);
  list.querySelectorAll<HTMLElement>('[role="option"]').forEach((li) => {
    li.classList.toggle('active', li === selected);
    li.setAttribute('aria-selected', String(li === selected));
  });
  input.setAttribute('aria-expanded', String(current.length > 0));
  if (selected) input.setAttribute('aria-activedescendant', selected.id);
  else input.removeAttribute('aria-activedescendant');
  if (scroll) selected?.scrollIntoView({ block: 'nearest' });
}

function paintPaletteMessage(): void {
  setSearchMessage(paletteMessage, paletteResultsMessage ??
    (palette.dataset.view === 'search' ? modelProgressMessage() : null));
}

function onModelProgress(): void {
  const settled = modelState === 'ready' || modelState === 'failed';
  if (!open || !overlay) return;
  const searching = palette.dataset.view === 'search';
  if (searching) paintPaletteMessage();
  const bar = progressEl.querySelector('span') as HTMLSpanElement;
  if (modelState === 'loading') {
    progressEl.classList.add('determinate');
    bar.style.width = `${Math.round(modelProgress * 100)}%`;
  } else {
    progressEl.classList.remove('determinate');
    bar.style.width = '';
    if (settled && searching && (input.value.trim() || chips.length)) render();
  }
}

function rowHTML(
  i: number,
  title: string,
  snippet: string,
  right: string
): string {
  return `
    <li class="kbar-item" role="option" id="kbar-opt-${i}">
      <div class="kbar-main">
        <span class="kbar-title">${title}</span>
        <span class="kbar-snippet">${snippet}</span>
      </div>
      ${right}
    </li>`;
}

function rowKey(row: Row | undefined): string | undefined {
  switch (row?.kind) {
    case 'commit': return chipLabel(row.chip);
    case 'nav': return row.u;
    case 'external': return row.url;
    case 'run': return row.command;
  }
}

function render(): void {
  const raw = input.value;
  const selectedKey = renderedQuery === raw ? rowKey(current[active]) : undefined;
  renderedQuery = raw;
  const rows: Row[] = [];
  const html: string[] = [];
  let message: SearchMessage | null = null;
  const showRows = (initial = 0) => {
    const selected = selectedKey ? rows.findIndex((row) => rowKey(row) === selectedKey) : -1;
    current = rows;
    active = selected < 0 ? initial : selected;
    list.innerHTML = html.join('');
    if (selected < 0) list.scrollTop = 0;
    paintActive(selected >= 0);
  };

  // Only a single leading slash token opens the command view.
  if (/^\/[a-z-]*\s*$/i.test(raw)) {
    setPaletteView('commands');
    const part = raw.trim().toLowerCase().replace(/^\/standard$/, '/pattern');
    commands.filter(({ name }) => name.startsWith(part)).forEach(({ name, description, run, keep }) => {
      rows.push({ kind: 'run', command: name, run, keep });
      html.push(
        rowHTML(
          rows.length - 1,
          `<span class="kbar-cmd">${esc(name)}</span>`,
          esc(description),
          `<span class="kbar-go">${key(K_RETURN)}</span>`
        )
      );
    });
    paletteResultsMessage = rows.length ? null : {
      kind: 'empty',
      text: 'No matching commands.',
    };
    paintPaletteMessage();
    showRows(part === '/' ? -1 : 0);
    return;
  }

  setPaletteView('search');
  lastQuery = raw;
  const pending = pendingToken(raw);
  const matches = pending ? filterSuggestions(pending) : [];
  const suggestions = matches.filter(({ chip }) => !hasChip(chips, chip));
  // A recognized trailing filter is separate from the query in either mode.
  // A trailing space (Shift+Space for an exact filter) keeps the token literal.
  const completingFilter = pending !== null && (matches.length > 0 || pending.length === 1);
  const text = (completingFilter ? raw.slice(0, -pending.length) : raw).trim();
  const { scopes, tags } = filterValues(chips);
  const externalChip = chips.find((c) => c.kind === 'external');
  fullSearchLink.href = seeAllUrl(completingFilter ? text : raw, scopes, tags);

  // completion suggestions for a filter being typed
  const showPageCounts = indexFacets && suggestions.some(({ chip }) => chip.kind !== 'external');
  if (showPageCounts) {
    const label = pending?.startsWith('#') ? 'Tags' : 'Sections';
    const unit = label === 'Tags' ? 'Pages with this tag' : 'Pages in this section';
    html.push(`<li class="kbar-label count-heading" aria-hidden="true"><span>${label}</span>${pageCountHeading(unit)}</li>`);
  }
  suggestions.forEach(({ chip, description }, i) => {
    let indicator = '';
    if (chip.kind === 'external') {
      if (showPageCounts && suggestions[i - 1]?.chip.kind !== 'external') {
        html.push('<li class="kbar-label" aria-hidden="true">Elsewhere</li>');
      }
    } else if (indexFacets) {
      const facets = chip.kind === 'scope' ? indexFacets.docsBySection : indexFacets.docsByTag;
      indicator = pageCountHTML(facets.get(chip.value)?.size ?? 0);
    }
    rows.push({ kind: 'commit', chip });
    html.push(
      rowHTML(
        rows.length - 1,
        `<span class="kbar-cmd">${esc(chipLabel(chip))}</span>`,
        esc(description),
        indicator
      )
    );
  });
  if (!index && pending?.startsWith('#') && !text) {
    message = indexMessage();
  }

  // external chip: action row using the free text
  if (externalChip) {
    const ext = EXTERNAL[externalChip.value];
    const url = text && ext.search ? ext.search(text) : ext.profile;
    rows.push({ kind: 'external', url });
    html.push(
      rowHTML(
        rows.length - 1,
        text && ext.search
          ? `Search my ${esc(ext.name)} for “${esc(text)}”`
          : `Open my ${esc(ext.name)}`,
        esc(url),
        `<span class="kbar-ext">${I_EXTERNAL}</span>`
      )
    );
  }

  if (!raw.trim() && chips.length === 0) {
    html.push('<li class="kbar-label">Start with</li>');
    MACROS.forEach((m) => {
      rows.push({
        kind: 'run',
        keep: true,
        run: () => {
          input.value = m.sigil;
          render();
          input.focus();
        },
      });
      html.push(
        rowHTML(
          rows.length - 1,
          `<span class="kbar-cmd">${esc(m.sigil)}</span>`,
          esc(m.d),
          `<span class="kbar-go">${key(K_RETURN)}</span>`
        )
      );
    });
  } else if (!externalChip && (text || scopes.length || tags.length)) {
    if (!index) {
      message = indexMessage();
    } else if (searchMode === 'grep' && text) {
      // grep mode in the palette: literal/regex matches, ranked by count
      const re = buildGrepRegex(text, grepOpts);
      if (!re) {
        message = INVALID_REGEX;
      } else {
        const pool = filteredEntries(index.entries, scopes, tags);
        const hits = patternHits(pool, re).slice(0, 5);
        if (hits.length === 0 && !completingFilter) message = noResults(text);
        hits.forEach((h) => {
          rows.push({ kind: 'nav', u: h.entry.u });
          const ex = excerptsOf(patternText(h.entry), [re], 1);
          html.push(
            rowHTML(
              rows.length - 1,
              resultTitle(h.entry),
              ex.length ? markMatches(ex[0], [re]) : esc(h.entry.s),
              resultMeta(h.entry, `<span class="kbar-kind">${formatMatchCount(h.count)}</span>`)
            )
          );
        });
      }
    } else {
      const sections = new Set<string>();
      const results = smartResults('palette', text, scopes, tags, RERANK_DEPTH, searchMode)
        .filter(({ entry }) => {
          const section = `${entry.u.split('#')[0]}\u0000${entry.h ?? ''}`;
          if (sections.has(section)) return false;
          sections.add(section);
          return true;
        })
        .slice(0, 5);
      const regexes = termRegexes(terms(text));
      const matchMessage = semanticMessage(results, text);
      if (!completingFilter || (matchMessage?.kind !== 'empty' && matchMessage?.kind !== 'weak')) {
        message = matchMessage;
      }
      // Bare filters with no query: the primary action is the aggregate
      // destination itself — the section page for @scope, the tag page
      // for #tag — pre-highlighted so Enter goes straight there. The
      // filtered entries below are a preview.
      if (!text) {
        scopes.forEach((s) => {
          rows.push({ kind: 'nav', u: `/${s === 'home' ? '' : s}` });
          html.push(
            `<li class="kbar-item kbar-more kbar-goto" role="option" id="kbar-opt-${rows.length - 1}">
               <span>Go to ${esc(s[0].toUpperCase() + s.slice(1))}</span> <span class="kbar-more-arrow">→</span>
             </li>`
          );
        });
        tags.forEach((t) => {
          rows.push({ kind: 'nav', u: `/tags/${encodeURIComponent(t)}/` });
          html.push(
            `<li class="kbar-item kbar-more kbar-goto" role="option" id="kbar-opt-${rows.length - 1}">
               <span>Go to everything tagged #${esc(t)}</span> <span class="kbar-more-arrow">→</span>
             </li>`
          );
        });
      }

      // Drop noise: anything whose share of confidence is ≤1% isn't worth
      // a row; redistribute shares over what remains.
      const shown = matchMessage?.kind === 'empty' ? [] : resultShares(results, (r) => r.conf);
      shown.forEach(({ row: r, pct }) => {
        rows.push({ kind: 'nav', u: r.entry.u });
        html.push(
          rowHTML(
            rows.length - 1,
            resultTitle(r.entry),
            markMatches(r.entry.s, regexes),
            resultMeta(r.entry, matchIndicator(pct))
          )
        );
      });
      // Offer browse links for any active scopes and tags.
      if (text) {
        scopes.forEach((s) => {
          rows.push({ kind: 'nav', u: `/${s === 'home' ? '' : s}` });
          html.push(
            `<li class="kbar-item kbar-more" role="option" id="kbar-opt-${rows.length - 1}">
               <span>Browse all of ${esc(s[0].toUpperCase() + s.slice(1))}</span> <span class="kbar-more-arrow">→</span>
             </li>`
          );
        });
        tags.forEach((t) => {
          rows.push({ kind: 'nav', u: `/tags/${encodeURIComponent(t)}/` });
          html.push(
            `<li class="kbar-item kbar-more" role="option" id="kbar-opt-${rows.length - 1}">
               <span>Browse everything tagged #${esc(t)}</span> <span class="kbar-more-arrow">→</span>
             </li>`
          );
        });
      }
    }
  }

  paletteResultsMessage = message;
  paintPaletteMessage();
  showRows();
}

// ── arrival flash ──

function flashTarget(u: string): void {
  const hash = u.split('#')[1];
  const el = hash ? document.getElementById(hash) : document.querySelector('main h1');
  if (!el) return;
  el.classList.remove('flash-target');
  void (el as HTMLElement).offsetWidth;
  el.classList.add('flash-target');
  setTimeout(() => el.classList.remove('flash-target'), 1800);
}

try {
  const pendingFlash = sessionStorage.getItem('kbar-flash');
  if (pendingFlash) {
    const [path] = pendingFlash.split('#');
    if (path === location.pathname) {
      sessionStorage.removeItem('kbar-flash');
      setTimeout(() => flashTarget(pendingFlash), 150);
    }
  }
} catch {}

// ── open/close & shortcuts ──

function updatePaletteViewport(): void {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const compact = compactSearchUI.matches;
  palette.style.setProperty('--kbar-viewport-top', compact ? `${viewport.offsetTop}px` : '');
  palette.style.setProperty('--kbar-viewport-height', compact ? `${viewport.height}px` : '');
}

function openPalette(): void {
  if (open) return;
  buildUI();
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  previousOverflow = document.body.style.overflow;
  open = true;
  overlay!.classList.add('open');
  document.body.style.overflow = 'hidden';
  updatePaletteViewport();
  window.visualViewport?.addEventListener('resize', updatePaletteViewport);
  window.visualViewport?.addEventListener('scroll', updatePaletteViewport);
  // Restore the last search and its filters after closing the palette.
  input.value = lastQuery;
  renderChips();
  render();
  input.focus({ preventScroll: true });
  if (input.value) input.select();
  if (!index) loadIndex().then(() => { if (open) render(); });
}

function closePalette(): void {
  if (!overlay || !open) return;
  const restoreFocus = overlay.contains(document.activeElement);
  open = false;
  overlay.classList.remove('open');
  document.body.style.overflow = previousOverflow;
  window.visualViewport?.removeEventListener('resize', updatePaletteViewport);
  window.visualViewport?.removeEventListener('scroll', updatePaletteViewport);
  palette.style.removeProperty('--kbar-viewport-top');
  palette.style.removeProperty('--kbar-viewport-height');
  input.setAttribute('aria-expanded', 'false');
  input.removeAttribute('aria-activedescendant');
  if (restoreFocus && previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
  previousFocus = null;
  if (paletteChangedMode) repaintSearchPage?.();
  paletteChangedMode = false;
}

document.addEventListener('keydown', (e) => {
  if (e.isComposing) return;
  const t = e.target as HTMLElement;
  const typing =
    t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    open ? closePalette() : openPalette();
  } else if (e.key === '/' && !typing && !open) {
    e.preventDefault();
    const sp = document.getElementById('sp-input') as HTMLInputElement | null;
    if (sp) sp.focus();
    else openPalette();
  } else if (e.key === 'Escape' && open) {
    e.preventDefault();
    if (palette.dataset.view === 'commands') returnToSearch();
    else closePalette();
  }
});

document.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest('[data-open-search]');
  if (btn) {
    e.preventDefault();
    openPalette();
  }
});

// Page elements can open the palette PRE-TYPED (advertises the palette
// while routing to a command): <a data-palette="/feedback">…</a>.
// The href stays as a no-JS fallback.
document.addEventListener('click', (e) => {
  const t = (e.target as HTMLElement).closest('[data-palette]');
  if (!t) return;
  e.preventDefault();
  openPalette();
  input.value = t.getAttribute('data-palette') || '';
  render();
});

// Show the conventional shortcut for this platform. Either works in the handler.
const platform = (navigator as Navigator & { userAgentData?: { platform: string } })
  .userAgentData?.platform;
const appleKeyboard = /Mac|iPhone|iPad|iPod/i.test(platform || navigator.userAgent);
document.querySelectorAll<HTMLButtonElement>('.nav-search').forEach((button) => {
  button.setAttribute('aria-keyshortcuts', appleKeyboard ? 'Meta+K' : 'Control+K');
  const hint = button.querySelector('kbd');
  if (hint) hint.textContent = appleKeyboard ? '⌘K' : 'Ctrl+K';
});

const repaintSearchPage = initSearchPage();
onSearchUpdate((event) => {
  if (event.kind === 'model') onModelProgress();
  else if (event.surface === 'palette' && open) render();
});

// Warm-up is lazy for real: wait a minimum delay AFTER load, then wait
// for browser idle (requestIdleCallback's timeout is a deadline, not a
// delay — without the outer timer the fetch would start ~immediately).
// Only the small index warms up — the 7.7MB model is never downloaded
// preemptively anymore; it exists solely as the cloud-rerank fallback.
const lazily = (fn: () => void, minDelay: number) =>
  setTimeout(
    () =>
      'requestIdleCallback' in window
        ? (window as any).requestIdleCallback(fn, { timeout: 4000 })
        : fn(),
    minDelay
  );
lazily(() => loadIndex(), 2000);
