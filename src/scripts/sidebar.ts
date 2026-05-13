function initSidebar(): void {
  const content = document.querySelector('.post-content') as HTMLElement | null;
  if (!content) return;

  const headingEls = Array.from(
    content.querySelectorAll<HTMLElement>('h2[id], h3[id]')
  ).filter((el) => !el.closest('[data-footnotes]'));

  if (headingEls.length === 0) return;

  const sidebar = document.createElement('nav');
  sidebar.className = 'scroll-sidebar';
  sidebar.setAttribute('aria-label', 'Document outline');

  const track = document.createElement('div');
  track.className = 'sidebar-track';

  const line = document.createElement('div');
  line.className = 'sidebar-line';
  track.appendChild(line);

  const progressBar = document.createElement('div');
  progressBar.className = 'sidebar-progress';
  track.appendChild(progressBar);

  const PAD_TOP = 6;
  const PAD_BOT = 8;
  const USABLE = 100 - PAD_TOP - PAD_BOT;

  // Line spans the full usable range — fixed in viewport space, independent
  // of article length so the track's top/bottom never move.
  line.style.top = `${PAD_TOP}%`;
  line.style.height = `${USABLE}%`;

  function toTrackPct(docFraction: number): number {
    return PAD_TOP + docFraction * USABLE;
  }

  interface HeadingEntry {
    el: HTMLElement;
    link: HTMLElement;
  }

  const headings: HeadingEntry[] = [];

  headingEls.forEach((el) => {
    const link = document.createElement('a');
    link.className = 'sidebar-item';
    const level = parseInt(el.tagName.slice(1), 10);
    link.classList.add(`level-${level}`);
    link.href = `#${el.id}`;

    const dot = document.createElement('span');
    dot.className = 'sidebar-dot';

    const label = document.createElement('span');
    label.className = 'sidebar-label';
    label.textContent = el.textContent || '';

    link.appendChild(dot);
    link.appendChild(label);
    track.appendChild(link);

    headings.push({ el, link });

    link.addEventListener('click', (e) => {
      e.preventDefault();
      const top =
        el.getBoundingClientRect().top +
        window.scrollY -
        window.innerHeight * 0.1;
      window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    });
  });

  sidebar.appendChild(track);
  document.body.appendChild(sidebar);

  function calculatePositions(): void {
    const docH = document.documentElement.scrollHeight;
    if (docH <= 0) return;
    headings.forEach((h) => {
      const headingTop = h.el.getBoundingClientRect().top + window.scrollY;
      h.link.style.top = `${toTrackPct(headingTop / docH)}%`;
    });
  }

  function onScroll(): void {
    const docH = document.documentElement.scrollHeight;
    const vpH = window.innerHeight;
    const scrollTop = window.scrollY;

    const highlightThreshold = vpH * 0.15;
    let activeIdx = 0;
    headings.forEach((h, i) => {
      if (h.el.getBoundingClientRect().top <= highlightThreshold) activeIdx = i;
    });
    headings.forEach((h, i) => {
      h.link.classList.toggle('active', i === activeIdx);
    });

    if (docH <= 0) return;
    // Pbar is the scrollbar thumb: top = top-of-viewport in doc,
    // height = fraction of doc currently visible.
    const pbarTopPct = toTrackPct(scrollTop / docH);
    const pbarHeightPct = Math.max(Math.min(1, vpH / docH) * USABLE, 2);
    progressBar.style.top = `${pbarTopPct}%`;
    progressBar.style.height = `${pbarHeightPct}%`;
  }

  function checkVisibility(): void {
    const contentLeft = content!.getBoundingClientRect().left;
    const visible = contentLeft > 60 && window.innerWidth >= 1024;
    sidebar.classList.toggle('visible', visible);
    const safeWidth = Math.max(0, contentLeft - 40);
    sidebar.style.setProperty('--sidebar-safe-width', `${safeWidth}px`);
  }

  document.addEventListener('mousemove', (e) => {
    const contentLeft = content!.getBoundingClientRect().left;
    const threshold = Math.min(contentLeft - 16, 300);
    sidebar.classList.toggle('hovering', e.clientX < threshold);
  });

  sidebar.addEventListener('mouseleave', () => {
    sidebar.classList.remove('hovering');
  });

  let ticking = false;
  window.addEventListener('scroll', () => {
    if (!ticking) {
      requestAnimationFrame(() => {
        onScroll();
        ticking = false;
      });
      ticking = true;
    }
  });

  window.addEventListener('resize', () => {
    calculatePositions();
    checkVisibility();
    onScroll();
  });

  calculatePositions();
  checkVisibility();
  onScroll();

  window.addEventListener('load', () => {
    calculatePositions();
    checkVisibility();
    onScroll();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initSidebar);
} else {
  initSidebar();
}
