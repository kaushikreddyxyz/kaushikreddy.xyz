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
    adjustedPct: number;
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

    headings.push({ el, link, docFraction: 0, adjustedPct: 0 });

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

  // Pause auto-scroll when user manually scrolls the sidebar
  let userScrollingSidebar = false;
  let userScrollTimer: ReturnType<typeof setTimeout>;
  track.addEventListener('wheel', () => {
    userScrollingSidebar = true;
    clearTimeout(userScrollTimer);
    userScrollTimer = setTimeout(() => {
      userScrollingSidebar = false;
    }, 3000);
  });

  function calculatePositions(): void {
    const docH = document.documentElement.scrollHeight;
    const trackH = track.clientHeight;
    const minGapPx = 24;

    headings.forEach((h) => {
      h.docFraction =
        (h.el.getBoundingClientRect().top + window.scrollY) / docH;
    });

    const posPx = headings.map(
      (h) => (toTrackPct(h.docFraction) / 100) * trackH
    );

    // Collision avoidance: push apart any overlapping dots
    for (let i = 1; i < posPx.length; i++) {
      if (posPx[i] < posPx[i - 1] + minGapPx) {
        posPx[i] = posPx[i - 1] + minGapPx;
      }
    }

    // No compression — dots may exceed 100%. The track pans to
    // keep the active heading visible, and clip-path on the
    // sidebar hides anything above/below the viewport.

    headings.forEach((h, i) => {
      h.adjustedPct = (posPx[i] / trackH) * 100;
      h.link.style.top = `${h.adjustedPct}%`;
    });

    // Stretch the line from first dot to last dot
    const firstPct = headings[0].adjustedPct;
    const lastPct = headings[headings.length - 1].adjustedPct;
    line.style.top = `${firstPct}%`;
    line.style.bottom = 'auto';
    line.style.height = `${lastPct - firstPct}%`;
  }

  function onScroll(): void {
    const docH = document.documentElement.scrollHeight;
    const vpH = window.innerHeight;
    const scrollTop = window.scrollY;
    const trackH = track.clientHeight;

    // ── Active heading (for green highlight): near top of viewport ──
    const highlightThreshold = vpH * 0.15;
    let activeIdx = 0;
    headings.forEach((h, i) => {
      if (h.el.getBoundingClientRect().top <= highlightThreshold) activeIdx = i;
    });
    headings.forEach((h, i) => {
      h.link.classList.toggle('active', i === activeIdx);
    });

    // ── Progress bar: synced with active heading, slight lag ──
    const cur = headings[activeIdx];
    const nxt = headings[activeIdx + 1];

    let barPct: number;
    if (nxt) {
      const curDocTop =
        cur.el.getBoundingClientRect().top + window.scrollY;
      const nxtDocTop =
        nxt.el.getBoundingClientRect().top + window.scrollY;
      const scrollPos = scrollTop + highlightThreshold;
      const t = Math.max(
        0,
        Math.min(1, (scrollPos - curDocTop) / (nxtDocTop - curDocTop))
      );
      barPct = cur.adjustedPct + t * (nxt.adjustedPct - cur.adjustedPct);
    } else {
      barPct = cur.adjustedPct;
    }

    const barHeightPct = Math.max((vpH / docH) * USABLE, 2);
    // Position bar so 10% is above the dot, 90% below
    progressBar.style.top = `${barPct - barHeightPct * 0.15}%`;
    progressBar.style.height = `${barHeightPct}%`;

    // ── Scroll track to keep active heading visible ──
    if (track.scrollHeight > track.clientHeight && !userScrollingSidebar) {
      const activePx =
        (headings[activeIdx].adjustedPct / 100) * track.scrollHeight;
      const target = Math.max(
        0,
        activePx - track.clientHeight * 0.4
      );
      track.scrollTo({ top: target, behavior: 'smooth' });
    }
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
