// Local font A/B lab: Cmd/Ctrl+Shift+F (or ?fonts, or the /fonts command).
// Prose, titles, subheadings, UI, and code each get a typeface,
// applied live via CSS custom properties and persisted until Reset.
interface Face {
  name: string;
  stack: string;
  kind: 'serif' | 'sans' | 'mono';
}

const FACES: Face[] = [
  { name: 'Suisse Works', stack: '"Suisse Works", Georgia, serif', kind: 'serif' },
  { name: 'PP Fragment Glare', stack: '"PP Fragment Glare", Georgia, serif', kind: 'serif' },
  { name: 'Gambetta', stack: '"Gambetta", Georgia, serif', kind: 'serif' },
  { name: 'Sentient', stack: '"Sentient", Georgia, serif', kind: 'serif' },
  { name: 'Erode', stack: '"Erode", Georgia, serif', kind: 'serif' },
  { name: 'Suisse Intl', stack: '"Suisse Intl", -apple-system, system-ui, sans-serif', kind: 'sans' },
  { name: 'PP Fragment Sans', stack: '"PP Fragment Sans", -apple-system, system-ui, sans-serif', kind: 'sans' },
  { name: 'General Sans', stack: '"General Sans", -apple-system, system-ui, sans-serif', kind: 'sans' },
  { name: 'Switzer', stack: '"Switzer", -apple-system, system-ui, sans-serif', kind: 'sans' },
  { name: 'Satoshi', stack: '"Satoshi", -apple-system, system-ui, sans-serif', kind: 'sans' },
  { name: 'Supreme', stack: '"Supreme", -apple-system, system-ui, sans-serif', kind: 'sans' },
  { name: 'Work Sans', stack: '"Work Sans", -apple-system, system-ui, sans-serif', kind: 'sans' },
  { name: 'Suisse Intl Mono', stack: '"Suisse Intl Mono", "SF Mono", Menlo, monospace', kind: 'mono' },
  { name: 'Geist Mono', stack: '"Geist Mono Variable", "SF Mono", Menlo, monospace', kind: 'mono' },
  { name: 'System Mono', stack: '"SF Mono", ui-monospace, Menlo, monospace', kind: 'mono' },
];

const SAME = 'Same as prose';
const DEFAULT_SANS = 'PP Fragment Sans';

interface Role {
  key: 'prose' | 'heading' | 'subheading' | 'ui' | 'mono';
  label: string;
  cssVar: string;
  kinds: ('serif' | 'sans' | 'mono')[];
  def: string;
  sample: string;
  extra?: string[]; // special options
  weight?: { key: string; label: string; cssVar: string };
}

const ROLES: Role[] = [
  {
    key: 'prose',
    label: 'Prose',
    cssVar: '--prose-font',
    kinds: ['serif', 'sans'],
    def: DEFAULT_SANS,
    sample: 'The quick brown fox jumps over the lazy dog.',
  },
  {
    key: 'heading',
    label: 'Titles',
    cssVar: '--heading',
    kinds: ['serif', 'sans'],
    def: 'Suisse Works',
    sample: 'Localizing Factual Recall',
    weight: { key: 'titleWeight', label: 'Title weight', cssVar: '--title-weight' },
  },
  {
    key: 'subheading',
    label: 'Subheadings',
    cssVar: '--subheading',
    kinds: ['serif', 'sans'],
    def: document.querySelector('.blog-entry h2, .search-page') ? 'Suisse Works' : 'PP Fragment Glare',
    sample: 'Experimental setup',
    weight: { key: 'subheadingWeight', label: 'Subheading weight', cssVar: '--subheading-weight' },
  },
  {
    key: 'ui',
    label: 'UI',
    cssVar: '--font',
    kinds: ['sans'],
    def: DEFAULT_SANS,
    sample: 'Notes · Blog · Research — Feb 7, 2026',
  },
  {
    key: 'mono',
    label: 'Code',
    cssVar: '--mono',
    kinds: ['mono'],
    def: 'Suisse Intl Mono',
    sample: 'const editing = rome(model, 17);',
  },
];

const HW_DEFAULT = 'Default';
const SUISSE_BOOK_FACES = new Set(['Suisse Works', 'Suisse Intl']);
const HWEIGHTS: [string, string][] = [
  [HW_DEFAULT, 'Page default'],
  ['350', '350'],
  ['400', 'Regular · 400'],
  ['450', '450'],
  ['500', 'Medium · 500'],
  ['600', 'Semibold · 600'],
  ['700', 'Bold · 700'],
];

// KEY is versioned: bumping it invalidates stale per-browser experiments
// whenever the production scheme is (re)decided — old overrides must not
// silently shadow the shipped design. fontlab2 -> fontlab3 on 2026-07-06
// (all headers Suisse Works 400, never bold).
// fontlab3 -> fontlab4 on 2026-07-07: headers Suisse Works / prose
// Suisse Intl / UI Supreme became the decided scheme.
// fontlab5 sets the Fragment defaults and separates titles from subheadings.
const KEY = 'fontlab5';
type Choice = Record<string, string>;

function stackFor(name: string): string | null {
  return FACES.find((f) => f.name === name)?.stack ?? null;
}

function stored(): Choice {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}');
  } catch {
    return {};
  }
}

function pickedWeight(choice: Choice, key: string, face: string): string {
  // Keep the old shared preview weight until each control is set independently.
  const weight = choice[key] ?? choice.hweight ?? HW_DEFAULT;
  // Earlier previews registered the Suisse Book files at 350.
  if (weight === '350' && SUISSE_BOOK_FACES.has(face)) return '450';
  if (weight === '600' && face === 'Suisse Works') return '700';
  return weight;
}

function apply(choice: Choice): void {
  const root = document.documentElement.style;
  for (const role of ROLES) {
    const picked = choice[role.key] || role.def;
    if (role.weight) {
      const weight = pickedWeight(choice, role.weight.key, picked);
      if (weight !== HW_DEFAULT) root.setProperty(role.weight.cssVar, weight);
      else if (picked === 'Suisse Works' && picked !== role.def) {
        root.setProperty(role.weight.cssVar, 'var(--serif-weight)');
      } else root.removeProperty(role.weight.cssVar);
    }
    if (picked === role.def) {
      root.removeProperty(role.cssVar);
      continue;
    }
    if (picked === SAME) {
      root.removeProperty(role.cssVar);
      continue;
    }
    const stack = stackFor(picked);
    if (stack) root.setProperty(role.cssVar, stack);
  }
}

let panel: HTMLDivElement | null = null;

function roleHTML(role: Role, choice: Choice): string {
  const picked = choice[role.key] || role.def;
  const opts = [
    ...(role.extra || []),
    ...FACES.filter((f) => role.kinds.includes(f.kind)).map((f) => f.name),
  ];
  const pickedStack =
    picked === SAME ? stackFor(choice['prose'] || DEFAULT_SANS) : stackFor(picked);
  const defaultWeight = role.def === 'Suisse Works' ? 'var(--serif-weight)' : '400';
  const weight = role.weight ? `font-weight:var(${role.weight.cssVar}, ${defaultWeight})` : '';
  return `<div class="fontlab-group" data-role="${role.key}">
    <p>${role.label}</p>
    <select name="${role.key}" aria-label="${role.label} font">
      ${opts
        .map(
          (o) => `<option value="${o}" ${o === picked ? 'selected' : ''}>${o}${
            o === role.def && o !== SAME ? ' (default)' : ''
          }</option>`
        )
        .join('')}
    </select>
    ${role.weight ? weightHTML(role.weight, choice, picked) : ''}
    <span class="fontlab-sample${picked === DEFAULT_SANS ? ' ui-text' : ''}" style='font-family:${pickedStack};${weight}'>${role.sample}</span>
  </div>`;
}

function weightHTML(weight: NonNullable<Role['weight']>, choice: Choice, face: string): string {
  const picked = pickedWeight(choice, weight.key, face);
  const book = SUISSE_BOOK_FACES.has(face);
  const options = HWEIGHTS.filter(([value]) =>
    !(book && value === '350') && !(face === 'Suisse Works' && value === '600')
  );
  return `<select name="${weight.key}" aria-label="${weight.label}">
      ${options.map(
        ([v, label]) => `<option value="${v}" ${v === picked ? 'selected' : ''}>${book && v === '450' ? 'Book · 450' : label}</option>`
      ).join('')}
    </select>`;
}

function paintPanel(): void {
  if (!panel) return;
  const choice = stored();
  panel.innerHTML = `
    <div class="fontlab-head"><strong>Font lab</strong><button type="button" data-fl-close aria-label="Close">×</button></div>
    ${ROLES.map((r) => roleHTML(r, choice)).join('')}
    <button type="button" class="fontlab-reset" data-fl-reset>Reset all to defaults</button>`;
}

export function toggleFontLab(): void {
  if (!import.meta.env.DEV) return;
  if (panel) {
    panel.remove();
    panel = null;
    return;
  }
  panel = document.createElement('div');
  panel.className = 'fontlab';
  paintPanel();
  document.body.appendChild(panel);

  panel.addEventListener('change', (e) => {
    const sel = e.target;
    if (!(sel instanceof HTMLSelectElement) || !sel.name) return;
    const choice = stored();
    choice[sel.name] = sel.value;
    try {
      localStorage.setItem(KEY, JSON.stringify(choice));
    } catch {}
    apply(choice);
    paintPanel();
  });
  panel.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-fl-close]')) toggleFontLab();
    if (t.closest('[data-fl-reset]')) {
      try {
        localStorage.removeItem(KEY);
      } catch {}
      apply({});
      paintPanel();
    }
  });
}

if (import.meta.env.DEV) {
  void import('../styles/font-lab.css');
  apply(stored());
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      toggleFontLab();
    }
  });
  if (new URLSearchParams(location.search).has('fonts')) toggleFontLab();
}
