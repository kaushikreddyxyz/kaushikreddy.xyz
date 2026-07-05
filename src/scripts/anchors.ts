// Section links: clicking a heading (or a sidenote) copies its deep link
// and sets the URL hash; arriving on any hash flashes the target.

function flash(el: Element): void {
  el.classList.remove('flash-target');
  void (el as HTMLElement).offsetWidth;
  el.classList.add('flash-target');
  setTimeout(() => el.classList.remove('flash-target'), 1800);
}

function copyLink(hash: string, el: Element): void {
  const url = `${location.origin}${location.pathname}#${hash}`;
  history.replaceState(null, '', `#${hash}`);
  navigator.clipboard?.writeText(url);
  el.classList.add('link-copied');
  setTimeout(() => el.classList.remove('link-copied'), 1300);
}

function initAnchors(): void {
  document
    .querySelectorAll<HTMLElement>(
      '.post-content h2[id], .post-content h3[id], .post-content h4[id]'
    )
    .forEach((h) => {
      h.classList.add('anchorable');
      h.setAttribute('title', 'Click to copy a link to this section');
      h.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).closest('a')) return;
        copyLink(h.id, h);
      });
    });

  // Arriving with a hash: flash whatever it points at.
  if (location.hash) {
    const el = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (el) setTimeout(() => flash(el), 200);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initAnchors);
} else {
  initAnchors();
}
