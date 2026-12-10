// Local font A/B lab: Cmd/Ctrl+Shift+F (or ?fonts, or the /fonts command).
// Prose, titles, subheadings, UI, and code each get a typeface,
// applied live via CSS custom properties and persisted until Reset.
import { isLocalPreview } from './local-preview';

interface Face {
  name: string;
  stack: string;
  kind: 'serif' | 'sans' | 'mono';
}

const FACES: Face[] = [
  { name: 'Suisse Works', stack: '"Suisse Works", Georgia, serif', kind: 'serif' },
  { name: 'PP Fragment Glare', stack: '"PP Fragment Glare", "Suisse Works", Georgia, serif', kind: 'serif' },
  { name: 'Gambetta', stack: '"Gambetta", Georgia, serif', kind: 'serif' },
  { name: 'Sentient', stack: '"Sentient", Georgia, serif', kind: 'serif' },
  { name: 'Erode', stack: '"Erode", Georgia, serif', kind: 'serif' },
  { name: 'Suisse Intl', stack: '"Suisse Intl", -apple-system, system-ui, sans-serif', kind: 'sans' },
  { name: 'PP Fragment Sans', stack: '"PP Fragment Sans", "Suisse Intl", -apple-system, system-ui, sans-serif', kind: 'sans' },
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
  },
  {
    key: 'subheading',
    label: 'Subheadings',
    cssVar: '--subheading',
    kinds: ['serif', 'sans'],
    def: 'PP Fragment Glare',
    sample: 'Experimental setup',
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

// Heading weight A/B: sets --hw, which every heading rule reads with its
// own production default as fallback (all headers 400 — never bold).
const HW_DEFAULT = 'Default';
const HWEIGHTS: [string, string][] = [
  [HW_DEFAULT, 'Default (Regular / 400)'],
  ['350', 'Book · 350'],
  ['400', 'Regular · 400'],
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

function apply(choice: Choice): void {
  const root = document.documentElement.style;
  for (const role of ROLES) {
    const picked = choice[role.key] || role.def;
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
  const hw = choice['hweight'];
  if (hw && hw !== HW_DEFAULT) root.setProperty('--hw', hw);
  else root.removeProperty('--hw');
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
  return `<div class="fontlab-group" data-role="${role.key}">
    <p>${role.label}</p>
    <select aria-label="${role.label} font">
      ${opts
        .map(
          (o) => `<option value="${o}" ${o === picked ? 'selected' : ''}>${o}${
            o === role.def && o !== SAME ? ' (default)' : ''
          }</option>`
        )
        .join('')}
    </select>
    <span class="fontlab-sample" style="font-family:${pickedStack}">${role.sample}</span>
  </div>`;
}

function hweightHTML(choice: Choice): string {
  const picked = choice['hweight'] || HW_DEFAULT;
  const headingPick = choice['heading'] || 'Suisse Works';
  const stack =
    headingPick === SAME ? stackFor(choice['prose'] || DEFAULT_SANS) : stackFor(headingPick);
  const weight = picked === HW_DEFAULT ? '400' : picked;
  return `<div class="fontlab-group" data-role="hweight">
    <p>Heading weight</p>
    <select aria-label="Heading weight">
      ${HWEIGHTS.map(
        ([v, label]) => `<option value="${v}" ${v === picked ? 'selected' : ''}>${label}</option>`
      ).join('')}
    </select>
    <span class="fontlab-sample" style="font-family:${stack};font-weight:${weight}">Localizing Factual Recall</span>
  </div>`;
}

function paintPanel(): void {
  if (!panel) return;
  const choice = stored();
  panel.innerHTML = `
    <div class="fontlab-head"><strong>Font lab</strong><button type="button" data-fl-close aria-label="Close">×</button></div>
    ${ROLES.map((r) => roleHTML(r, choice) + (r.key === 'heading' ? hweightHTML(choice) : '')).join('')}
    <button type="button" class="fontlab-reset" data-fl-reset>Reset all to defaults</button>`;
}

export function toggleFontLab(): void {
  if (!isLocalPreview) return;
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
    const sel = e.target as HTMLSelectElement;
    const role = sel.closest('.fontlab-group')?.getAttribute('data-role');
    if (!role) return;
    const choice = stored();
    choice[role] = sel.value;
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

if (isLocalPreview) {
  apply(stored());
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      toggleFontLab();
    }
  });
  if (new URLSearchParams(location.search).has('fonts')) toggleFontLab();
}
