function initSidebar(): void {
  const content = document.querySelector('.post-content') as HTMLElement | null;
  if (!content) return;

  // Only h2 headings — keeps the sidebar clean on long posts.
  const headingEls = Array.from(
    content.querySelectorAll<HTMLElement>('h2[id]')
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

  // The usable vertical band on the track, in percent.
  const PAD_TOP = 6;
  const PAD_BOT = 8;
  const USABLE = 100 - PAD_TOP - PAD_BOT;

  function toTrackPct(docFraction: number): number {
    return PAD_TOP + docFraction * USABLE;
  }

  interface HeadingEntry {
    el: HTMLElement;
    link: HTMLElement;
    docFraction: number;
  }

  const headings: HeadingEntry[] = [];

  headingEls.forEach((el) => {
    const link = document.createElement('a');
    link.className = 'sidebar-item';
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

  function calculatePositions(): void {
    const docH = document.documentElement.scrollHeight;
    const trackH = track.clientHeight;
    const minGapPx = 24;

    // Raw proportional positions
    headings.forEach((h) => {
      h.docFraction =
        (h.el.getBoundingClientRect().top + window.scrollY) / docH;
    });

    // Convert to pixels, then push apart any that overlap.
    const posPx = headings.map(
      (h) => (toTrackPct(h.docFraction) / 100) * trackH
    );
    for (let i = 1; i < posPx.length; i++) {
      if (posPx[i] < posPx[i - 1] + minGapPx) {
        posPx[i] = posPx[i - 1] + minGapPx;
      }
    }

    // Apply
    headings.forEach((h, i) => {
      h.link.style.top = `${(posPx[i] / trackH) * 100}%`;
    });
  }

  function onScroll(): void {
    const docH = document.documentElement.scrollHeight;
    const vpH = window.innerHeight;
    const scrollTop = window.scrollY;

    // Progress bar = viewport window in document-fraction space.
    progressBar.style.top = `${toTrackPct(scrollTop / docH)}%`;
    progressBar.style.height = `${Math.max((vpH / docH) * USABLE, 1.5)}%`;

    // Active heading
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
