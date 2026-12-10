// Decorative icons. Label the containing link or control for assistive technology.
function icon(id: string, size = '1em'): string {
  return `<svg class="nav-icon" width="${size}" height="${size}" aria-hidden="true" focusable="false"><use href="/icons/navigation.svg#${id}"></use></svg>`;
}

export const ARROW_LEFT = icon('arrow-left');
export const ARROW_RIGHT = icon('arrow-right');
export const CHEVRON_RIGHT = icon('chevron-right', '0.8em');
export const I_EXTERNAL = icon('link-external', '13');
export const ARROW_UP = icon('arrow-up', '11');
export const ARROW_DOWN = icon('arrow-down', '11');
export const CHEVRONS_UP_DOWN = icon('chevrons-up-down', '11');
export const K_RETURN = icon('corner-down-left', '11');
export const K_TAB = icon('arrow-right-to-line', '11');
