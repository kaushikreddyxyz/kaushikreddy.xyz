// Generic copy affordance, usable straight from markdown:
//
//   inline:  <span data-copy data-copy-label="email">kr@example.com</span>
//   custom:  <span data-copy="actual payload">displayed text</span>
//   block:   <div data-copy class="copy-block">some content</div>
//
// Every [data-copy] element gets a small icon button appended; clicking
// it copies the data-copy value (or the element's own text) and shows
// the standard toast — "Copied <label>" when data-copy-label is set.
import { toast } from './toast';

const ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2.5" ry="2.5"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;

function initCopyables(): void {
  document.querySelectorAll<HTMLElement>('[data-copy]').forEach((el) => {
    if (el.querySelector(':scope > .copy-inline')) return;
    el.classList.add('copyable');

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'copy-inline';
    const label = el.getAttribute('data-copy-label');
    btn.setAttribute('aria-label', label ? `Copy ${label}` : 'Copy');
    btn.setAttribute('title', label ? `Copy ${label}` : 'Copy');
    btn.innerHTML = ICON;

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      // The button contributes no text nodes, so textContent stays clean.
      const payload = el.getAttribute('data-copy') || el.textContent?.trim() || '';
      if (!payload) return;
      navigator.clipboard?.writeText(payload);
      toast(label ? `Copied ${label}` : 'Copied');
    });

    el.appendChild(btn);
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initCopyables);
} else {
  initCopyables();
}
