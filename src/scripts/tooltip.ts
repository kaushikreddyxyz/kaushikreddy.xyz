let activeTooltip: HTMLElement | null = null;
let activeTarget: HTMLElement | null = null;

function show(target: HTMLElement) {
  if (activeTooltip) activeTooltip.remove();

  const text = target.getAttribute('data-tooltip');
  if (!text) return;

  const tooltip = document.createElement('div');
  tooltip.className = 'tooltip';
  const label = document.createElement('span');
  label.className = 'ui-text';
  label.textContent = text;
  tooltip.append(label);
  tooltip.setAttribute('role', 'tooltip');
  document.body.appendChild(tooltip);

  const rect = target.getBoundingClientRect();
  tooltip.style.left = rect.left + window.scrollX + rect.width / 2 + 'px';
  tooltip.style.top = rect.bottom + window.scrollY + 6 + 'px';

  activeTooltip = tooltip;
  activeTarget = target;
}

function hide() {
  if (activeTooltip) {
    activeTooltip.remove();
    activeTooltip = null;
    activeTarget = null;
  }
}

export function hideCurrentTooltip() {
  hide();
}

export function initTooltips() {
  document.addEventListener('mouseover', (e) => {
    const target = (e.target as HTMLElement).closest('[data-tooltip]') as HTMLElement | null;
    if (target && target !== activeTarget) {
      show(target);
    } else if (!target) {
      hide();
    }
  });

  document.addEventListener('click', hide);
}
