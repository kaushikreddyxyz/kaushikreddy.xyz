import { bibtex } from '../lib/citation';
import { index } from '../lib/search-engine';
import type { SearchMode } from '../lib/search-matching';
import { SITE_ACTIONS, FEEDBACK_FORM_URL, CAL_COMMAND, CAL_USERNAME, CONTACT_EMAIL, EMBED_COMMAND, SUDO_MESSAGE } from '../lib/site-actions.mjs';
import { copyText } from './copy-core';
import { toast } from './toast';
import { toggleFontLab } from './fontlab';
import { iframeHTML } from '../lib/embed';

interface PaletteCommand {
  name: string;
  description: string;
  run: () => void;
  keep?: boolean;
  aliases?: string[];
}

function copyBibtex(): void {
  const url = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href;
  if (!url) return;
  const payload = document.querySelector<HTMLMetaElement>('meta[name="bibtex"]')?.content;
  void copyText(payload ?? bibtex({
    title: document.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.content ?? document.title,
    authors: ['Kaushik Reddy'], date: null, url,
  }), 'BibTeX');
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

export function createPaletteCommands(switchMode: (mode: SearchMode) => void): PaletteCommand[] {
  const md = document.querySelector<HTMLLinkElement>('link[type="text/markdown"]');
  const embed = document.querySelector<HTMLLinkElement>('link[type="application/json+oembed"]');
  const handlers: Partial<Record<string, () => void>> = {
    [CAL_COMMAND]: openCalBooking,
    '/feedback': () => window.open(FEEDBACK_FORM_URL, '_blank', 'noopener'),
    '/cite': copyBibtex,
    '/email': () => copyText(CONTACT_EMAIL, 'email'),
    '/latest': openLatestPost,
    '/random': openRandomPost,
    '/url': () => copyText(location.href.replace(/[?#].*$/, ''), 'link'),
    '/md': () => window.open(md?.href ?? '/llms.txt', '_blank', 'noopener'),
    '/pattern': () => switchMode('grep'),
    '/semantic': () => switchMode('smart'),
    '/sudo': () => toast(SUDO_MESSAGE),
  };
  if (embed) handlers[EMBED_COMMAND] = () => {
    const pageURL = new URL(embed.href).searchParams.get('url')!;
    return copyText(iframeHTML(new URL(pageURL), embed.title), 'embed code');
  };
  const commands: PaletteCommand[] = [];
  for (const { command: name, description, aliases, url, newTab } of SITE_ACTIONS) {
    const run = handlers[name] ?? (url && (() => newTab ? window.open(url, '_blank', 'noopener') : location.assign(url)));
    if (!run) continue;
    const label = name === '/md' && !md ? 'Open the Markdown index (new tab)' : description;
    commands.push({ name, description: label, run, aliases, keep: ['/pattern', '/semantic'].includes(name) });
  }
  if (import.meta.env.DEV) {
    commands.push({ name: '/fonts', description: 'Open the font lab', run: toggleFontLab });
  }
  return commands;
}
