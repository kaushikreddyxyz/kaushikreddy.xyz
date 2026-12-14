// Enhance the server-rendered outline. Heading IDs and native fragment links
// stay the source of truth for direct links, history and keyboard navigation.
function initOutline(nav: HTMLElement): void {
  const panel = nav.querySelector('details')!;
  const summary = panel.querySelector('summary')!;
  const titleLink = nav.querySelector<HTMLAnchorElement>('.outline-title')!;
  const caption = summary.querySelector('.outline-caption')!;
  const progress = nav.querySelector('progress')!;
  const article = nav.closest('article')!;
  const showControl = article.querySelector<HTMLElement>('.show-outline');
  const content = article.querySelector<HTMLElement>('.post-content')!;
  const scrollArea = nav.querySelector<HTMLElement>('.outline-scroll')!;
  const links = [...nav.querySelectorAll<HTMLAnchorElement>('.outline-row a')];
  const sections = links.flatMap(link => {
    const heading = document.getElementById(decodeURIComponent(link.hash.slice(1)));
    return heading ? [{ heading, link }] : [];
  });
  if (!sections.length) return;
  const wide = matchMedia('(min-width: 66rem)');
  const firstHeading = sections[0].heading;
  firstHeading.dataset.outlineFirst = '';
  const branches = [...nav.querySelectorAll<HTMLButtonElement>('button[aria-controls]')].map(button => ({
    button,
    list: document.getElementById(button.getAttribute('aria-controls')!)!,
    item: button.closest('li')!,
  }));
  const overrides = new Map<HTMLLIElement, boolean>();
  let current = -1;

  function updateCaption(): void {
    const section = sections[current]?.link.textContent;
    caption.textContent = wide.matches ? titleLink.textContent :
      panel.open || !section ? 'Article outline' : section;
    if (wide.matches && current < 0) titleLink.setAttribute('aria-current', 'location');
    else titleLink.removeAttribute('aria-current');
  }

  function showBranch(branch: typeof branches[number], open: boolean): void {
    branch.button.setAttribute('aria-expanded', String(open));
    branch.list.hidden = !open;
  }

  function revealCurrentLink(): void {
    const link = sections[current]?.link;
    if (!panel.open || !link?.offsetHeight) return;
    const bounds = scrollArea.getBoundingClientRect();
    const row = link.getBoundingClientRect();
    if (row.top < bounds.top) scrollArea.scrollTop += row.top - bounds.top;
    else if (row.bottom > bounds.bottom) scrollArea.scrollTop += row.bottom - bounds.bottom;
  }

  function activate(index: number, reveal = false): void {
    if (index === current && !reveal) return;
    const previous = sections[current]?.link;
    const link = sections[index]?.link;
    previous?.removeAttribute('aria-current');
    link?.setAttribute('aria-current', 'location');
    current = index;
    updateCaption();
    for (const branch of branches) {
      const inPath = !!link && branch.item.contains(link);
      if (inPath && (reveal || !previous || !branch.item.contains(previous))) overrides.delete(branch.item);
      const show = overrides.get(branch.item) ?? inPath;
      // Keep a focused subsection usable while the article scrolls past it.
      showBranch(branch, show || branch.list.contains(document.activeElement));
    }
    if (!scrollArea.contains(document.activeElement)) revealCurrentLink();
  }

  for (const branch of branches) {
    branch.button.hidden = false;
    showBranch(branch, false);
    branch.button.addEventListener('click', () => {
      const open = branch.list.hidden;
      overrides.set(branch.item, open);
      showBranch(branch, open);
    });
  }

  function updateFromScroll(): void {
    if (nav.hidden) return;
    if (!wide.matches) {
      const docked = !!showControl ||
        firstHeading.getBoundingClientRect().bottom <= parseFloat(getComputedStyle(nav).top);
      nav.toggleAttribute('data-docked', docked);
      if (!docked) panel.open = false;
    }
    const readingTop = parseFloat(getComputedStyle(firstHeading).scrollMarginTop)
      + (!showControl && nav.hasAttribute('data-docked') ? summary.offsetHeight : 0);
    const body = content.getBoundingClientRect();
    // Start at the first line and finish when the last line enters the viewport.
    const travel = body.height - (window.innerHeight - readingTop);
    const fraction = travel > 0 ? (readingTop - body.top) / travel : Number(body.bottom <= window.innerHeight);
    progress.value = 100 * Math.max(0, Math.min(1, fraction));
    progress.hidden = false;

    const threshold = readingTop + 2;
    let start = 0, end = sections.length;
    while (start < end) {
      const mid = Math.floor((start + end) / 2);
      if (sections[mid].heading.getBoundingClientRect().top <= threshold) start = mid + 1;
      else end = mid;
    }
    // Short final sections may never reach the activation line.
    const bottom = Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight;
    const target = bottom ? sections.findIndex(section => section.link.hash === location.hash) : -1;
    const targetInView = target >= 0 && sections[target].heading.getBoundingClientRect().top >= threshold - 3;
    const readingSection = bottom && window.scrollY > 0 ? sections.length - 1 : start - 1;
    activate(targetInView ? target : readingSection);
  }

  let frame = 0;
  function scheduleUpdate(): void {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; updateFromScroll(); });
  }

  function followHash(): void {
    const index = sections.findIndex(section => section.link.hash === location.hash);
    if (index >= 0) activate(index, true);
    else scheduleUpdate();
  }

  function measureHeader(): void {
    if (nav.hidden) return;
    article.style.setProperty('--outline-header-height', `${summary.getBoundingClientRect().height}px`);
    scheduleUpdate();
  }

  function updatePosition(): void {
    if (nav.hidden) return;
    if (wide.matches) {
      const offset = firstHeading.getBoundingClientRect().top - content.getBoundingClientRect().top;
      nav.style.setProperty('--outline-start', `${offset}px`);
    }
    scheduleUpdate();
  }

  function setLayout(): void {
    panel.open = !nav.hidden && wide.matches;
    nav.toggleAttribute('data-docked', !wide.matches && !!showControl);
    updateCaption();
    updatePosition();
    measureHeader();
  }

  if (showControl) {
    const key = `outline:${location.pathname}`;
    nav.hidden = true;
    try { nav.hidden = localStorage.getItem(key) !== 'true'; } catch { /* Storage may be disabled. */ }
    showControl.hidden = !nav.hidden;
    showControl.querySelector('button')!.addEventListener('click', () => {
      showControl.hidden = true;
      nav.hidden = false;
      setLayout();
      panel.open = true;
      summary.focus({ preventScroll: true });
      try { localStorage.setItem(key, 'true'); } catch { /* Keep the in-page choice. */ }
    });
  }

  nav.setAttribute('data-ready', '');
  setLayout();
  followHash();
  panel.addEventListener('toggle', () => {
    // Reopen the current path even if the reader collapsed it last time.
    if (panel.open && !wide.matches) activate(current, true);
    else {
      updateCaption();
      revealCurrentLink();
    }
  });
  wide.addEventListener('change', setLayout);
  window.addEventListener('hashchange', followHash);
  window.addEventListener('scroll', scheduleUpdate, { passive: true });
  window.addEventListener('resize', updatePosition);
  new ResizeObserver(measureHeader).observe(summary);
  new ResizeObserver(updatePosition).observe(firstHeading);
  new ResizeObserver(updatePosition).observe(content);
  document.fonts.ready.then(scheduleUpdate);

  nav.addEventListener('click', event => {
    const link = (event.target as Element).closest('a');
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (!wide.matches) panel.open = false;
    activate(sections.findIndex(section => section.link === link), true);
  });
  nav.addEventListener('keydown', event => {
    if (event.key === 'Escape' && panel.open) {
      panel.open = false;
      summary.focus({ preventScroll: true });
    }
  });
  document.addEventListener('pointerdown', event => {
    if (!wide.matches && panel.open && !nav.contains(event.target as Node)) panel.open = false;
  });
}

document.querySelectorAll<HTMLElement>('.article-outline').forEach(initOutline);
