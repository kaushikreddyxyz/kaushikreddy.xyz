// Lucide arrows shared with the palette's keyboard hints.
export const ARROW_UP =
  '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 7-7 7 7"/><path d="M12 19V5"/></svg>';
export const ARROW_DOWN =
  '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14"/><path d="m19 12-7 7-7-7"/></svg>';
const CHEVRONS_UP_DOWN =
  '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/></svg>';

const sortCycles = {
  date: [
    { key: 'newest', label: 'newest first', direction: -1 },
    { key: 'oldest', label: 'oldest first', direction: 1 },
  ],
  title: [
    { key: 'title', label: 'title A–Z', direction: 1 },
    { key: 'title-desc', label: 'title Z–A', direction: -1 },
  ],
  length: [
    { key: 'shortest', label: 'shortest first', direction: 1 },
    { key: 'longest', label: 'longest first', direction: -1 },
  ],
} as const;

type SortCycle = (typeof sortCycles)[keyof typeof sortCycles];
export type SortOrder = SortCycle[number];

interface SortFields {
  title: string;
  heading?: string | null;
  date?: string | null;
  length?: number;
}

const compareTitles = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true }).compare;

export function findSortOrder(key: string | null | undefined): SortOrder | undefined {
  return Object.values(sortCycles).flat().find((order) => order.key === key);
}

export function sortRows<T>(rows: T[], order: SortOrder | undefined, fields: (row: T) => SortFields): T[] {
  if (!order) return rows;
  const { key, direction } = order;
  return rows.map((row) => ({ row, ...fields(row) })).sort((first, second) => {
    if (key === 'title' || key === 'title-desc') {
      const byTitle = compareTitles(first.title, second.title);
      return direction * (byTitle || compareTitles(first.heading ?? '', second.heading ?? ''));
    }
    if (key === 'shortest' || key === 'longest') {
      if (first.length == null || second.length == null) {
        return Number(second.length != null) - Number(first.length != null);
      }
      return direction * (first.length - second.length);
    }
    if (!first.date || !second.date) return Number(!!second.date) - Number(!!first.date);
    return direction * first.date.localeCompare(second.date);
  }).map(({ row }) => row);
}

export function wireSortControls(
  controls: HTMLElement,
  initial: SortOrder | undefined,
  onChange: (order: SortOrder | undefined) => void,
): void {
  const defaultOrder = findSortOrder(controls.dataset.sortDefault);
  let order = initial ?? defaultOrder;
  const reset = controls.querySelector<HTMLButtonElement>('[data-sort-reset]');
  const resetLabel = reset?.textContent?.trim() ?? 'Default';
  const resetHint = resetLabel === 'Relevance' ? 'Deselect' : 'Restore default order';
  const status = controls.querySelector<HTMLElement>('[data-sort-status]')!;
  const buttons = [...controls.querySelectorAll<HTMLButtonElement>('button[value]')].map((button) => ({
    button,
    arrow: button.querySelector<HTMLElement>('.sort-arrow')!,
    cycle: sortCycles[button.value as keyof typeof sortCycles],
  }));
  const nextOrder = ([first, reverse]: SortCycle) =>
    order === first ? reverse : order === reverse ? defaultOrder : first;

  const paint = () => {
    reset?.setAttribute('aria-pressed', String(!order));
    for (const { button, arrow, cycle } of buttons) {
      const active = order === cycle[0] || order === cycle[1] ? order : undefined;
      const next = nextOrder(cycle);
      button.setAttribute('aria-pressed', String(Boolean(active)));
      arrow.innerHTML = active ? (active.direction === 1 ? ARROW_UP : ARROW_DOWN) : CHEVRONS_UP_DOWN;
      button.title = next ? next.label.charAt(0).toUpperCase() + next.label.slice(1) : resetHint;
    }
  };
  const changeOrder = (next: SortOrder | undefined) => {
    order = next;
    paint();
    onChange(order);
    status.textContent = order ? `Sorted ${order.label}.` : `Sorted by ${resetLabel.toLowerCase()}.`;
  };
  reset?.addEventListener('click', () => changeOrder(defaultOrder));
  for (const { button, cycle } of buttons) {
    button.addEventListener('click', () => changeOrder(nextOrder(cycle)));
  }
  paint();
}

export function initSortableMenus(): void {
  for (const menu of document.querySelectorAll<HTMLElement>('[data-sortable-menu]')) {
    const controls = menu.querySelector<HTMLElement>('[data-sort-controls]');
    const list = menu.querySelector<HTMLElement>('[data-sort-list]');
    if (!controls || !list) continue;
    const defaultOrder = findSortOrder(controls.dataset.sortDefault);
    const initial = findSortOrder(new URLSearchParams(location.search).get('sort'));
    const rows = [...list.children] as HTMLElement[];
    const reorder = (order: SortOrder | undefined) => {
      list.append(...sortRows(rows, order, ({ dataset }) => ({
        title: dataset.sortTitle ?? '',
        date: dataset.sortDate,
        length: dataset.sortLength === undefined ? undefined : Number(dataset.sortLength),
      })));
    };
    if (initial && initial !== defaultOrder) reorder(initial);
    wireSortControls(controls, initial, (order) => {
      reorder(order);
      const url = new URL(location.href);
      if (order && order !== defaultOrder) url.searchParams.set('sort', order.key);
      else url.searchParams.delete('sort');
      history.replaceState(null, '', url);
    });
  }
}
