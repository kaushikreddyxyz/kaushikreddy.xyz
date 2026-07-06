// Generic copy affordance, usable straight from markdown:
//
//   inline:  <span data-copy data-copy-label="email">kr@example.com</span>
//   custom:  <span data-copy="actual payload">displayed text</span>
//   block:   <div data-copy class="copy-block">some content</div>
//
// Every [data-copy] element gets the site's ONE copy-button structure
// (see copy-core.ts) appended: click → clipboard → labeled toast →
// checkmark animation, identical to the code/LaTeX block buttons.
import { makeCopyButton } from './copy-core';

function initCopyables(): void {
  document.querySelectorAll<HTMLElement>('[data-copy]').forEach((el) => {
    if (el.querySelector(':scope > .copy-inline')) return;
    el.classList.add('copyable');

    const label = el.getAttribute('data-copy-label');
    // Empty element -> standalone icon button: the payload lives in the
    // data-copy attribute and the display text (if any) is written as
    // ordinary markdown beside it, fully detached from what is copied.
    const solo = (el.textContent?.trim() || '') === '';
    const btn = makeCopyButton({
      className: solo ? 'copy-inline copy-solo' : 'copy-inline',
      label: label ? `Copy ${label}` : 'Copy',
      toastMsg: label ? `Copied ${label}` : 'Copied',
      size: 13,
      // The button contributes no text nodes, so textContent stays clean.
      getPayload: () =>
        el.getAttribute('data-copy') || el.textContent?.trim() || '',
    });

    el.appendChild(btn);
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initCopyables);
} else {
  initCopyables();
}
