import { hideCurrentTooltip } from './tooltip';

const COPY_ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;

const CHECK_ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;

const resetTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

export function initCopyButtons() {
  document.querySelectorAll('.post-content pre').forEach((pre) => {
    if (pre.closest('.code-wrapper')) return;

    const button = document.createElement('button');
    button.className = 'copy-button';
    button.setAttribute('aria-label', 'Copy code');
    button.setAttribute('type', 'button');
    button.setAttribute('data-tooltip', 'Copy');
    button.innerHTML = COPY_ICON;

    button.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      hideCurrentTooltip();
      const codeEl = pre.querySelector('code');
      const code = codeEl?.textContent || pre.textContent || '';
      try {
        await navigator.clipboard.writeText(code);
        copySuccess(button);
      } catch (err) {
        console.error('Failed to copy:', err);
      }
    });

    const wrapper = document.createElement('div');
    wrapper.className = 'code-wrapper';
    pre.parentNode!.insertBefore(wrapper, pre);
    wrapper.appendChild(pre);
    wrapper.appendChild(button);
  });

  document.querySelectorAll('.post-content .katex-display').forEach((mathBlock) => {
    if (mathBlock.querySelector('.copy-button-math')) return;

    const button = document.createElement('button');
    button.className = 'copy-button copy-button-math';
    button.setAttribute('aria-label', 'Copy equation');
    button.setAttribute('type', 'button');
    button.setAttribute('data-tooltip', 'Copy');
    button.innerHTML = COPY_ICON;

    button.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      hideCurrentTooltip();
      const annotation = mathBlock.querySelector('annotation[encoding="application/x-tex"]');
      const latex = annotation?.textContent || '';
      if (!latex) return;

      try {
        await navigator.clipboard.writeText(latex);
        copySuccess(button);
      } catch (err) {
        console.error('Failed to copy:', err);
      }
    });

    mathBlock.appendChild(button);
  });
}

function copySuccess(button: HTMLElement) {
  // Cancel any prior reset timer for this button
  const prev = resetTimers.get(button);
  if (prev) clearTimeout(prev);

  button.innerHTML = CHECK_ICON;
  button.classList.add('copied');
  button.removeAttribute('data-tooltip');

  const timer = setTimeout(() => {
    button.classList.remove('copied');
    button.setAttribute('data-tooltip', 'Copy');
    // Swap back to copy icon only after the fade-out finishes,
    // so the copy icon never appears while opacity is still > 0.
    setTimeout(() => {
      button.innerHTML = COPY_ICON;
    }, 200);
    resetTimers.delete(button);
  }, 2000);

  resetTimers.set(button, timer);
}
