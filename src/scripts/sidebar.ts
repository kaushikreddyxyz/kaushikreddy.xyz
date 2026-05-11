function initSidebar(): void {
  const content = document.querySelector('.post-content') as HTMLElement | null;
  if (!content) return;

  const headingEls = Array.from(
    content.querySelectorAll<HTMLElement>('h2[id], h3[id]')
  ).filter((el) => !el.closest('[data-footnotes]'));

  if (headingEls.length === 0) return;

  // Build sidebar DOM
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

  // Track padding: the usable area of the track lives between these
  // percentages, leaving visual breathing room at top and bottom.
  const TRACK_TOP_PCT = 6;
  const TRACK_BOTTOM_PCT = 8;
  const TRACK_USABLE_PCT = 100 - TRACK_TOP_PCT - TRACK_BOTTOM_PCT;

  // Map a document fraction (0..1) to a track percentage.
  // Both dots and the progress bar use this same function,
  // so they share a single coordinate system.
  function toTrackPct(docFraction: number): number {
    return TRACK_TOP_PCT + docFraction * TRACK_USABLE_PCT;
  }

  interface HeadingEntry {
    el: HTMLElement;
    link: HTMLElement;
    docFraction: number;
  }

  const headings: HeadingEntry[] = [];

  headingEls.forEach((el) => {
    const link = document.createElement('a');
    link.className = `sidebar-item depth-${el.tagName.toLowerCase()}`;
    link.href = `#${el.id}`;

    const dot = document.createElement('span');
    dot.className = 'sidebar-dot';

    const label = document.createElement('span');
    label.className = 'sidebar-label';
    label.textContent = el.textContent || '';

    link.appendChild(dot);
    link.appendChild(label);
    track.appendChild(link);

    headings.push({ el, link, docFraction: 0 });

    link.addEventListener('click', (e) => {
      e.preventDefault();
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  sidebar.appendChild(track);
  document.body.appendChild(sidebar);

  // Measure heading positions as fractions of total document height.
  function calculatePositions(): void {
    const docH = document.documentElement.scrollHeight;
    headings.forEach((h) => {
      h.docFraction = (h.el.getBoundingClientRect().top + window.scrollY) / docH;
      h.link.style.top = `${toTrackPct(h.docFraction)}%`;
    });
  }

  function onScroll(): void {
    const docH = document.documentElement.scrollHeight;
    const vpH = window.innerHeight;
    const scrollTop = window.scrollY;

    // The progress bar represents the viewport window within the document.
    // Its top and height use the same coordinate space as the dots.
    const vpTopFraction = scrollTop / docH;
    const vpHeightFraction = vpH / docH;

    progressBar.style.top = `${toTrackPct(vpTopFraction)}%`;
    progressBar.style.height = `${Math.max(vpHeightFraction * TRACK_USABLE_PCT, 1.5)}%`;

    // Active heading: the last heading whose top has scrolled past
    // a threshold near the top of the viewport.
    let activeIdx = 0;
    headings.forEach((h, i) => {
      if (h.el.getBoundingClientRect().top <= 100) activeIdx = i;
    });
    headings.forEach((h, i) => {
      h.link.classList.toggle('active', i === activeIdx);
    });
  }

  function checkVisibility(): void {
    const contentLeft = content!.getBoundingClientRect().left;
    const visible = contentLeft > 60 && window.innerWidth >= 1024;
    sidebar.classList.toggle('visible', visible);

    // Cap label width so labels never overlap content
    const safeWidth = Math.max(0, contentLeft - 40);
    sidebar.style.setProperty('--sidebar-safe-width', `${safeWidth}px`);
  }

  // Show labels when cursor is near the left edge
  document.addEventListener('mousemove', (e) => {
    const contentLeft = content!.getBoundingClientRect().left;
    const threshold = Math.min(contentLeft - 16, 300);
    sidebar.classList.toggle('hovering', e.clientX < threshold);
  });

  sidebar.addEventListener('mouseleave', () => {
    sidebar.classList.remove('hovering');
  });

  // Throttled scroll handler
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

  // Initial setup
  calculatePositions();
  checkVisibility();
  onScroll();

  // Recalculate after full page load (fonts, images, math)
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
