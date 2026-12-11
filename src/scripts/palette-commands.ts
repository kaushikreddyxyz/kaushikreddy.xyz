import { index } from '../lib/search-engine';
import type { SearchMode } from '../lib/search-matching';
import { MCP_URL, FEEDBACK_FORM_URL, CAL_COMMAND, CAL_USERNAME, CONTACT_EMAIL, EMBED_COMMAND } from '../lib/site-actions.mjs';
import { copyText } from './copy-core';
import { toast } from './toast';
import { toggleFontLab } from './fontlab';
import { iframeHTML } from '../lib/embed';

interface PaletteCommand {
  name: string;
  description: string;
  run: () => void;
  keep?: boolean;
}

// BibTeX for the current page (title/date/url are already in the DOM).
function copyBibtex(): void {
  const title =
    document.querySelector('.post-header h1')?.textContent?.trim() ||
    document.title.replace(/ — Kaushik Reddy$/, '');
  const dt = document.querySelector('.post-meta time')?.getAttribute('datetime');
  const year = dt ? dt.slice(0, 4) : String(new Date().getFullYear());
  const slug = (location.pathname.split('/').filter(Boolean).pop() || 'site').replace(
    /[^a-z0-9]/gi,
    ''
  );
  const bib = `@misc{reddy${year}${slug},
  author = {Reddy, Kaushik},
  title = {${title}},
  year = {${year}},
  howpublished = {\\url{https://kaushikreddy.xyz${location.pathname}}}
}`;
  void copyText(bib, 'BibTeX');
}

// /calendar: native Cal.com booking. The embed SDK is loaded lazily on
// first use and opens their booking flow as an in-page modal (branded
// with the site accent). If the embed fails to come up, fall back to
// opening cal.com in a new tab so booking always works.
const CAL_LINK = CAL_USERNAME;
let calBooted = false;

function bootCal(): void {
  if (calBooted) return;
  calBooted = true;
  // Official embed loader (queue shim; embed.js drains the queue).
  /* eslint-disable */
  (function (C: any, A: string, L: string) {
    let p = function (a: any, ar: any) { a.q.push(ar); };
    let d = C.document;
    C.Cal = C.Cal || function () {
      let cal = C.Cal; let ar = arguments;
      if (!cal.loaded) {
        cal.ns = {}; cal.q = cal.q || [];
        d.head.appendChild(d.createElement('script')).src = A;
        cal.loaded = true;
      }
      if (ar[0] === L) {
        const api: any = function () { p(api, arguments); };
        const namespace = ar[1]; api.q = api.q || [];
        if (typeof namespace === 'string') {
          cal.ns[namespace] = cal.ns[namespace] || api;
          p(cal.ns[namespace], ar); p(cal, ['initNamespace', namespace]);
        } else p(cal, ar);
        return;
      }
      p(cal, ar);
    };
  })(window, 'https://app.cal.com/embed/embed.js', 'init');
  /* eslint-enable */
  const w = window as any;
  w.Cal('init', { origin: 'https://cal.com' });
  w.Cal('ui', {
    theme: 'light',
    cssVarsPerTheme: { light: { 'cal-brand': '#2a7a57' } },
    hideEventTypeDetails: false,
  });
}

function openCalBooking(): void {
  bootCal();
  (window as any).Cal('modal', { calLink: CAL_LINK });
  // Fallback: if the embed modal hasn't materialized shortly, use a tab.
  setTimeout(() => {
    if (!document.querySelector('cal-modal-box')) {
      window.open(`https://cal.com/${CAL_LINK}`, '_blank', 'noopener');
    }
  }, 3500);
}

function openLatestPost(): void {
  const docs = new Map<string, string>();
  (index?.entries || []).forEach((e) => {
    const u = e.u.split('#')[0];
    if (/^(\/blog|\/notes|\/research)\//.test(u) && e.d) {
      if (!docs.has(u) || e.d > docs.get(u)!) docs.set(u, e.d);
    }
  });
  const best = [...docs.entries()].sort((a, b) => (a[1] < b[1] ? 1 : -1))[0];
  if (best) location.assign(best[0]);
}

function openRandomPost(): void {
  const docs = [
    ...new Set(
      (index?.entries || [])
        .map((e) => e.u.split('#')[0])
        .filter((u) => /^(\/blog|\/notes|\/research)\//.test(u))
    ),
  ];
  if (docs.length) location.assign(docs[Math.floor(Math.random() * docs.length)]);
}

function openMarkdown(): void {
  const m = location.pathname.match(/^(\/blog|\/notes|\/research)\/([^/]+)\/?$/);
  const raw = m
    ? `/raw/${m[1]}/${m[2]}.md`
    : location.pathname === '/'
      ? '/raw/pages/home.md'
      : location.pathname.startsWith('/now')
        ? '/raw/pages/now.md'
        : null;
  if (raw) window.open(raw, '_blank', 'noopener');
}

export function createPaletteCommands(switchMode: (mode: SearchMode) => void): PaletteCommand[] {
  const commands: PaletteCommand[] = [
    { name: CAL_COMMAND, description: 'Open my booking calendar', run: openCalBooking },
    {
      name: '/feedback', description: 'Send me anonymous feedback (new tab)',
      run: () => window.open(FEEDBACK_FORM_URL, '_blank', 'noopener'),
    },
    { name: '/now', description: 'See what I’m doing now', run: () => location.assign('/now/') },
    { name: '/cite', description: 'Copy BibTeX for this page', run: copyBibtex },
    { name: '/email', description: 'Copy my email address', run: () => copyText(CONTACT_EMAIL, 'email') },
    { name: '/latest', description: 'Open the newest post', run: openLatestPost },
    { name: '/random', description: 'Open a random post', run: openRandomPost },
    {
      name: '/mcp', description: 'Copy the URL for the MCP endpoint',
      run: () => copyText(MCP_URL, 'MCP endpoint'),
    },
    {
      name: '/url', description: 'Copy URL for this page',
      run: () => copyText(location.href.replace(/[?#].*$/, ''), 'link'),
    },
    { name: '/md', description: 'Open this page as Markdown (new tab)', run: openMarkdown },
    { name: '/pattern', description: 'Use pattern search', run: () => switchMode('grep'), keep: true },
    { name: '/semantic', description: 'Use semantic search', run: () => switchMode('smart'), keep: true },
    {
      name: '/sudo', description: 'Request elevated privileges',
      run: () => toast('Nice try. This incident will be reported.'),
    },
  ];
  const discovery = document.querySelector<HTMLLinkElement>('link[type="application/json+oembed"]');
  if (discovery) {
    commands.push({
      name: EMBED_COMMAND, description: 'Copy embed code for this page',
      run: () => {
        const pageURL = new URL(discovery.href).searchParams.get('url')!;
        return copyText(iframeHTML(new URL(pageURL), discovery.title), 'embed code');
      },
    });
  }
  if (import.meta.env.DEV) {
    commands.push({ name: '/fonts', description: 'Open the font lab', run: toggleFontLab });
  }
  return commands;
}
