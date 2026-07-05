const COPY_ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2.5" ry="2.5"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;

const CHECK_ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;

import { toast } from './toast';

const resetTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

function createButton(label: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.className = 'copy-button';
  button.setAttribute('aria-label', label);
  button.setAttribute('type', 'button');
  button.innerHTML = COPY_ICON;
  return button;
}

// The button lives in a sticky rail so it rides along as the reader
// scrolls down a tall block, instead of being pinned to the block's top.
function createRail(button: HTMLElement): HTMLDivElement {
  const rail = document.createElement('div');
  rail.className = 'copy-rail';
  rail.appendChild(button);
  return rail;
}

export function initCopyButtons() {
  document.querySelectorAll('.post-content pre').forEach((pre) => {
    if (pre.closest('.code-wrapper')) return;

    const button = createButton('Copy code');

    button.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const codeEl = pre.querySelector('code');
      const code = codeEl?.textContent || pre.textContent || '';
      try {
        await navigator.clipboard.writeText(code);
        copySuccess(button, 'Copied code');
      } catch (err) {
        console.error('Failed to copy:', err);
      }
    });

    const wrapper = document.createElement('div');
    wrapper.className = 'code-wrapper';
    pre.parentNode!.insertBefore(wrapper, pre);
    wrapper.appendChild(createRail(button));
    wrapper.appendChild(pre);
  });

  document.querySelectorAll('.post-content .katex-display').forEach((mathBlock) => {
    if (mathBlock.querySelector('.copy-button-math')) return;

    const button = createButton('Copy equation');
    button.classList.add('copy-button-math');

    button.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const annotation = mathBlock.querySelector('annotation[encoding="application/x-tex"]');
      const latex = annotation?.textContent || '';
      if (!latex) return;

      try {
        await navigator.clipboard.writeText(latex);
        copySuccess(button, 'Copied LaTeX');
      } catch (err) {
        console.error('Failed to copy:', err);
      }
    });

    mathBlock.insertBefore(createRail(button), mathBlock.firstChild);
  });
}

function copySuccess(button: HTMLElement, msg: string) {
  toast(msg);
  // Cancel any prior reset timer for this button
  const prev = resetTimers.get(button);
  if (prev) clearTimeout(prev);

  button.innerHTML = CHECK_ICON;
  button.classList.add('copied');

  const timer = setTimeout(() => {
    button.classList.remove('copied');
    // Swap back to copy icon only after the fade-out finishes,
    // so the copy icon never appears while opacity is still > 0.
    setTimeout(() => {
      button.innerHTML = COPY_ICON;
    }, 200);
    resetTimers.delete(button);
  }, 2000);

  resetTimers.set(button, timer);
}
