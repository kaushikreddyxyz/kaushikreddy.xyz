// Font A/B lab: press Cmd/Ctrl+Shift+F (or visit any page with ?fonts) to
// open a small panel that live-swaps the site's serif (prose/headings) and
// sans (UI) tokens. The choice persists in localStorage until Reset, so
// you can browse the whole site in a candidate pairing.

const SERIFS: [string, string][] = [
  ['Gambetta', '"Gambetta", Georgia, serif'],
  ['Sentient', '"Sentient", Georgia, serif'],
  ['Erode', '"Erode", Georgia, serif'],
  ['Suisse Works', '"Suisse Works", Georgia, serif'],
];

const SANSES: [string, string][] = [
  ['Suisse Intl', '"Suisse Intl", -apple-system, system-ui, sans-serif'],
  ['General Sans', '"General Sans", -apple-system, system-ui, sans-serif'],
  ['Switzer', '"Switzer", -apple-system, system-ui, sans-serif'],
  ['Work Sans', '"Work Sans", -apple-system, system-ui, sans-serif'],
];

const KEY = 'fontlab';

interface Choice {
  serif: string;
  sans: string;
}

function apply(choice: Choice | null): void {
  const root = document.documentElement.style;
  if (!choice) {
    root.removeProperty('--serif');
    root.removeProperty('--heading');
    root.removeProperty('--font');
    return;
  }
  const serif = SERIFS.find(([n]) => n === choice.serif)?.[1];
  const sans = SANSES.find(([n]) => n === choice.sans)?.[1];
  if (serif) {
    root.setProperty('--serif', serif);
    root.setProperty('--heading', serif);
  }
  if (sans) root.setProperty('--font', sans);
}

function stored(): Choice | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

apply(stored());

let panel: HTMLDivElement | null = null;

function group(title: string, names: [string, string][], sel: string, kind: string): string {
  return `<div class="fontlab-group"><p>${title}</p>${names
    .map(
      ([n]) =>
        `<label><input type="radio" name="fl-${kind}" value="${n}" ${
          n === sel ? 'checked' : ''
        }/><span style="font-family:${names.find(([m]) => m === n)?.[1]}">${n}</span></label>`
    )
    .join('')}</div>`;
}

function togglePanel(): void {
  if (panel) {
    panel.remove();
    panel = null;
    return;
  }
  const cur = stored() || { serif: 'Gambetta', sans: 'Suisse Intl' };
  panel = document.createElement('div');
  panel.className = 'fontlab';
  panel.innerHTML = `
    <div class="fontlab-head"><strong>Font lab</strong><button type="button" data-fl-close aria-label="Close">×</button></div>
    ${group('Prose & headings', SERIFS, cur.serif, 'serif')}
    ${group('UI', SANSES, cur.sans, 'sans')}
    <button type="button" class="fontlab-reset" data-fl-reset>Reset to default</button>`;
  document.body.appendChild(panel);
  panel.addEventListener('change', () => {
    const serif =
      (panel!.querySelector('input[name="fl-serif"]:checked') as HTMLInputElement)?.value ||
      cur.serif;
    const sans =
      (panel!.querySelector('input[name="fl-sans"]:checked') as HTMLInputElement)?.value ||
      cur.sans;
    const choice = { serif, sans };
    try {
      localStorage.setItem(KEY, JSON.stringify(choice));
    } catch {}
    apply(choice);
  });
  panel.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-fl-close]')) togglePanel();
    if (t.closest('[data-fl-reset]')) {
      try {
        localStorage.removeItem(KEY);
      } catch {}
      apply(null);
      togglePanel();
    }
  });
}

document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    togglePanel();
  }
});

// Reachable from the search palette's /fonts command.
(window as any).__fontlabToggle = togglePanel;

if (new URLSearchParams(location.search).has('fonts')) togglePanel();
