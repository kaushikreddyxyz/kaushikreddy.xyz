function initSidebar(): void {
  const content = document.querySelector('.post-content') as HTMLElement | null;
  if (!content) return;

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

  interface HeadingEntry {
    el: HTMLElement;
    link: HTMLElement;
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

    headings.push({ el, link });

    link.addEventListener('click', (e) => {
      e.preventDefault();
      // Land heading at ~10% from top of viewport
      const top =
        el.getBoundingClientRect().top +
        window.scrollY -
        window.innerHeight * 0.1;
      window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    });
  });

  sidebar.appendChild(track);
  document.body.appendChild(sidebar);

  function onScroll(): void {
    // Active heading: last one scrolled past ~15% of viewport
    const threshold = window.innerHeight * 0.15;
    let activeIdx = 0;
    headings.forEach((h, i) => {
      if (h.el.getBoundingClientRect().top <= threshold) activeIdx = i;
    });
    headings.forEach((h, i) => {
      h.link.classList.toggle('active', i === activeIdx);
    });

    // Auto-scroll sidebar to keep active item visible
    headings[activeIdx]?.link.scrollIntoView({
      block: 'nearest',
      behavior: 'smooth',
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
    checkVisibility();
    onScroll();
  });

  checkVisibility();
  onScroll();

  window.addEventListener('load', () => {
    checkVisibility();
    onScroll();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initSidebar);
} else {
  initSidebar();
}
