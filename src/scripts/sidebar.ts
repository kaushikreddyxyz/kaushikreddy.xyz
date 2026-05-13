import { estimateReadingTime } from './reading-time';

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

  // Header: title (Suisse Works) + reading-time and date (Suisse Intl).
  const titleEl = document.querySelector<HTMLElement>('.post-header h1');
  const dateEl = document.querySelector<HTMLTimeElement>('.post-meta time');
  const header = document.createElement('div');
  header.className = 'sidebar-header';

  if (titleEl) {
    const title = document.createElement('div');
    title.className = 'sidebar-title';
    title.textContent = titleEl.textContent || '';
    header.appendChild(title);
  }

  const submeta = document.createElement('div');
  submeta.className = 'sidebar-submeta';

  const reading = estimateReadingTime(content.innerHTML);
  if (reading.minutes > 0) {
    const rt = document.createElement('span');
    rt.className = 'sidebar-readtime';
    rt.textContent = `${reading.short} read`;
    submeta.appendChild(rt);
  }

  if (dateEl) {
    const dateText = dateEl.textContent?.trim();
    if (dateText) {
      const date = document.createElement('span');
      date.className = 'sidebar-date';
      date.textContent = dateText;
      submeta.appendChild(date);
    }
  }

  if (submeta.childElementCount > 0) header.appendChild(submeta);
  if (header.childElementCount > 0) sidebar.appendChild(header);

  const track = document.createElement('div');
  track.className = 'sidebar-track';

  const line = document.createElement('div');
  line.className = 'sidebar-line';
  track.appendChild(line);

  const progressBar = document.createElement('div');
  progressBar.className = 'sidebar-progress';
  track.appendChild(progressBar);

  const PAD_TOP_PCT = 6;
  const PAD_BOT_PCT = 8;
  const MIN_GAP_PX = 24;

  interface HeadingEntry {
    el: HTMLElement;
    link: HTMLElement;
    docTop: number;
    pos: number;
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

    headings.push({ el, link, docTop: 0, pos: 0 });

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

  let innerH = 0;
  let padTopPx = 0;
  let padBotPx = 0;
  let docH = 0;

  function calculatePositions(): void {
    const windowH = window.innerHeight;
    docH = document.documentElement.scrollHeight;
    if (docH <= 0 || windowH <= 0) return;

    padTopPx = (windowH * PAD_TOP_PCT) / 100;
    padBotPx = (windowH * PAD_BOT_PCT) / 100;
    const usableWindowH = windowH - padTopPx - padBotPx;

    headings.forEach((h) => {
      h.docTop = h.el.getBoundingClientRect().top + window.scrollY;
    });

    // Lay out dots proportionally in visible-window space, then push apart
    // any that would collide. If the last dot exceeds the visible bottom,
    // the inner track grows to accommodate (sidebar then internally pans).
    headings.forEach((h, i) => {
      const target = padTopPx + (h.docTop / docH) * usableWindowH;
      h.pos = i === 0 ? target : Math.max(target, headings[i - 1].pos + MIN_GAP_PX);
    });

    const lastPos = headings[headings.length - 1].pos;
    innerH = Math.max(windowH, lastPos + padBotPx);

    track.style.height = `${innerH}px`;
    line.style.top = `${padTopPx}px`;
    line.style.height = `${innerH - padTopPx - padBotPx}px`;
    headings.forEach((h) => {
      h.link.style.top = `${h.pos}px`;
    });
  }

  // Piecewise-linear map: a doc-y coordinate to its inner-track pixel.
  // Anchored at each heading dot so pbar edges land exactly on a dot when
  // that heading is at the viewport's top/bottom.
  function docToTrack(docPos: number): number {
    if (headings.length === 0) return padTopPx;
    const first = headings[0];
    if (docPos <= first.docTop) {
      const segLen = first.docTop;
      const t = segLen > 0 ? Math.max(0, docPos) / segLen : 1;
      return padTopPx + t * (first.pos - padTopPx);
    }
    for (let i = 0; i < headings.length - 1; i++) {
      const a = headings[i];
      const b = headings[i + 1];
      if (docPos < b.docTop) {
        const segLen = b.docTop - a.docTop;
        const t = segLen > 0 ? (docPos - a.docTop) / segLen : 0;
        return a.pos + t * (b.pos - a.pos);
      }
    }
    const last = headings[headings.length - 1];
    const segLen = docH - last.docTop;
    const t = segLen > 0 ? Math.min(1, (docPos - last.docTop) / segLen) : 1;
    return last.pos + t * (innerH - padBotPx - last.pos);
  }

  function onScroll(): void {
    const vpH = window.innerHeight;
    const scrollTop = window.scrollY;

    const highlightThreshold = vpH * 0.15;
    let activeIdx = 0;
    headings.forEach((h, i) => {
      if (h.docTop - scrollTop <= highlightThreshold) activeIdx = i;
    });
    headings.forEach((h, i) => {
      h.link.classList.toggle('active', i === activeIdx);
    });

    if (docH <= 0 || innerH <= 0) return;

    const pbarTop = docToTrack(scrollTop);
    const pbarBot = docToTrack(scrollTop + vpH);
    progressBar.style.top = `${pbarTop}px`;
    progressBar.style.height = `${Math.max(pbarBot - pbarTop, 2)}px`;

    // Pan the inner track linearly with page scroll so the track's visible
    // top locks to the window top at scrollTop=0 and its visible bottom
    // locks to the window bottom at scrollTop=max.
    const scrollable = Math.max(0, innerH - vpH);
    const scrollDenom = Math.max(1, docH - vpH);
    const pageFrac = Math.min(1, Math.max(0, scrollTop / scrollDenom));
    track.style.transform = `translateY(${-pageFrac * scrollable}px)`;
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
