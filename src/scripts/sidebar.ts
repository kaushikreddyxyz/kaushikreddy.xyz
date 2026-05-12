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
    adjustedPct: number; // track % after collision avoidance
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

    headings.push({ el, link, docFraction: 0, adjustedPct: 0 });

    // Fix 1: land heading at ~10% from top of viewport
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

    // If dots overflow the track, compress proportionally to fit
    const maxPx = trackH * 0.92;
    if (posPx.length > 1 && posPx[posPx.length - 1] > maxPx) {
      const first = posPx[0];
      const last = posPx[posPx.length - 1];
      const scale = (maxPx - first) / (last - first);
      for (let i = 1; i < posPx.length; i++) {
        posPx[i] = first + (posPx[i] - first) * scale;
      }
    }

    // Apply and store adjusted positions
    headings.forEach((h, i) => {
      h.adjustedPct = (posPx[i] / trackH) * 100;
      h.link.style.top = `${h.adjustedPct}%`;
    });
  }

  function onScroll(): void {
    const docH = document.documentElement.scrollHeight;
    const vpH = window.innerHeight;
    const scrollTop = window.scrollY;

    // Fix 2: active heading detection with matching threshold
    const threshold = vpH * 0.15;
    let activeIdx = 0;
    headings.forEach((h, i) => {
      if (h.el.getBoundingClientRect().top <= threshold) activeIdx = i;
    });
    headings.forEach((h, i) => {
      h.link.classList.toggle('active', i === activeIdx);
    });

    // Fix 3: progress bar interpolates between ADJUSTED dot positions
    // so it stays in sync with the visual dot layout.
    const active = headings[activeIdx];
    const next = headings[activeIdx + 1];

    let barPct: number;
    if (next) {
      // How far between active and next heading in document space?
      const activeDocTop =
        active.el.getBoundingClientRect().top + window.scrollY;
      const nextDocTop =
        next.el.getBoundingClientRect().top + window.scrollY;
      const scrollPos = scrollTop + threshold;
      const t = Math.max(
        0,
        Math.min(1, (scrollPos - activeDocTop) / (nextDocTop - activeDocTop))
      );
      // Interpolate between their adjusted track positions
      barPct =
        active.adjustedPct + t * (next.adjustedPct - active.adjustedPct);
    } else {
      barPct = active.adjustedPct;
    }

    const barHeightPct = Math.max((vpH / docH) * USABLE, 2);
    progressBar.style.top = `${barPct}%`;
    progressBar.style.height = `${barHeightPct}%`;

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
