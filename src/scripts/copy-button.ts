import { makeCopyButton } from './copy-core';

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

    const button = makeCopyButton({
      className: 'copy-button',
      label: 'Copy code',
      toastMsg: 'Copied code',
      getPayload: () =>
        pre.querySelector('code')?.textContent || pre.textContent || '',
    });

    const wrapper = document.createElement('div');
    wrapper.className = 'code-wrapper';
    pre.parentNode!.insertBefore(wrapper, pre);
    wrapper.appendChild(createRail(button));
    wrapper.appendChild(pre);
  });

  document.querySelectorAll('.post-content .katex-display').forEach((mathBlock) => {
    if (mathBlock.querySelector('.copy-button-math')) return;

    const button = makeCopyButton({
      className: 'copy-button copy-button-math',
      label: 'Copy equation',
      toastMsg: 'Copied LaTeX',
      getPayload: () =>
        mathBlock.querySelector('annotation[encoding="application/x-tex"]')
          ?.textContent || '',
    });

    mathBlock.insertBefore(createRail(button), mathBlock.firstChild);
  });
}
