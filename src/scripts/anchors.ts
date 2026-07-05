// Section links: clicking a heading copies its deep link and updates the
// URL hash (no jump, no inline decoration — feedback is the standard
// bottom-right toast). Arriving on any hash flashes the target.
import { toast } from './toast';

function flash(el: Element): void {
  el.classList.remove('flash-target');
  void (el as HTMLElement).offsetWidth;
  el.classList.add('flash-target');
  setTimeout(() => el.classList.remove('flash-target'), 1800);
}

export function copySectionLink(hash: string): void {
  const url = `${location.origin}${location.pathname}#${hash}`;
  history.replaceState(null, '', `#${hash}`);
  navigator.clipboard?.writeText(url);
  toast('Copied link');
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
        copySectionLink(h.id);
      });
    });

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
