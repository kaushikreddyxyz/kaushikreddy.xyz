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

  // Layout constants
  const PAD_TOP = 0.06;
  const PAD_BOTTOM = 0.08;
  const USABLE = 1 - PAD_TOP - PAD_BOTTOM;
  const BAR_HEIGHT_PCT = 12;

  interface HeadingEntry {
    el: HTMLElement;
    link: HTMLElement;
    pos: number;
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

    headings.push({ el, link, pos: 0 });

    link.addEventListener('click', (e) => {
      e.preventDefault();
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  sidebar.appendChild(track);
  document.body.appendChild(sidebar);

  function calculatePositions(): void {
    const docH = document.documentElement.scrollHeight;
    headings.forEach((h) => {
      h.pos = (h.el.getBoundingClientRect().top + window.scrollY) / docH;
      const pct = (PAD_TOP + h.pos * USABLE) * 100;
      h.link.style.top = `${pct}%`;
    });
  }

  function onScroll(): void {
    const maxScroll =
      document.documentElement.scrollHeight - window.innerHeight;
    const fraction = maxScroll > 0 ? window.scrollY / maxScroll : 0;

    // Progress bar
    const progressTop = (PAD_TOP + fraction * USABLE) * 100;
    progressBar.style.top = `${progressTop}%`;
    progressBar.style.height = `${BAR_HEIGHT_PCT}%`;

    // Active heading: last heading scrolled past the viewport threshold
    let activeIdx = 0;
    headings.forEach((h, i) => {
      if (h.el.getBoundingClientRect().top <= 120) activeIdx = i;
    });
    headings.forEach((h, i) => {
      h.link.classList.toggle('active', i === activeIdx);
    });
  }

  function checkVisibility(): void {
    const contentLeft = content!.getBoundingClientRect().left;
    // Show sidebar only if there's enough space and viewport is wide
    const visible = contentLeft > 60 && window.innerWidth >= 1024;
    sidebar.classList.toggle('visible', visible);

    // Cap label width so they never overlap content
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
