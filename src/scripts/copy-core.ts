// The one copy-button structure for the whole site. Everything that
// copies — code blocks, LaTeX blocks, inline/block [data-copy] units —
// builds its button here, so behavior is identical everywhere: click →
// clipboard → labeled toast → icon swaps to a checkmark (checkin
// animation) and swaps back after 2s.
import { toast } from './toast';

export const copyIcon = (size: number): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2.5" ry="2.5"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;

export const checkIcon = (size: number): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;

export async function copyText(
  payload: string,
  label?: string,
  report: (text: string, copied: boolean) => void = toast,
): Promise<void> {
  if (!payload) return;
  try {
    await navigator.clipboard.writeText(payload);
  } catch {
    report('Could not copy to the clipboard.', false);
    return;
  }
  report(label ? `Copied ${label}` : 'Copied', true);
}

const resetTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

export function copySuccess(button: HTMLElement, msg: string, size = 16): void {
  toast(msg);
  const prev = resetTimers.get(button);
  if (prev) clearTimeout(prev);
  button.style.color = '';

  button.innerHTML = checkIcon(size);
  button.classList.add('copied');

  const timer = setTimeout(() => {
    // The checkmark is green-only: .copied carried the color, so pin it
    // inline for the fade-out — otherwise the still-visible check snaps
    // to the default ink while opacity drains.
    button.style.color = 'var(--accent)';
    button.classList.remove('copied');
    // Swap back only after the fade-out finishes, so the copy icon
    // never appears while opacity is still > 0. Tracked in resetTimers
    // so a re-click mid-fade can't fire a stale swap.
    const swap = setTimeout(() => {
      button.innerHTML = copyIcon(size);
      button.style.color = '';
      resetTimers.delete(button);
    }, 200);
    resetTimers.set(button, swap);
  }, 2000);

  resetTimers.set(button, timer);
}

export interface CopyButtonOpts {
  className: string;
  label: string;
  toastMsg: string;
  getPayload: () => string;
  size?: number;
}

export function makeCopyButton(opts: CopyButtonOpts): HTMLButtonElement {
  const size = opts.size ?? 16;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = opts.className;
  button.setAttribute('aria-label', opts.label);
  button.setAttribute('title', opts.label);
  button.innerHTML = copyIcon(size);

  button.addEventListener('click', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const payload = opts.getPayload();
    if (!payload) return;
    try {
      await navigator.clipboard.writeText(payload);
      copySuccess(button, opts.toastMsg, size);
    } catch (err) {
      console.error('Failed to copy:', err);
    }
  });

  return button;
}
