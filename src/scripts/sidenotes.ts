import { copySectionLink } from './anchors';

function enableEndnoteReturns(section: HTMLElement): void {
  let pending = 0;
  let pointerType = '';
  const cancel = () => window.clearTimeout(pending);
  document.addEventListener('pointerdown', event => {
    cancel();
    pointerType = event.pointerType;
  }, true);
  document.addEventListener('keydown', cancel, true);
  section.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.detail > 1 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target;
    if (!(target instanceof Element) ||
        target.closest('a, button, input, select, textarea, label, summary, audio, video, [contenteditable], [role="button"], [role="link"]')) return;

    const row = target.closest('.footnote-body')?.parentElement ?? target;
    const link = row.querySelector<HTMLAnchorElement>(':scope > a[data-footnote-backref]');
    if (!link || !window.getSelection()?.isCollapsed) return;
    const follow = () => {
      if (window.getSelection()?.isCollapsed) link.click();
    };
    // Leave time for a second mouse click to select a word. Taps and the
    // numbered anchor itself return immediately.
    if (pointerType === 'touch') follow();
    else pending = window.setTimeout(follow, 450);
  });
}

function linkHighlight(ref: HTMLAnchorElement, note: HTMLElement): void {
  let hovered = false;
  const mark = (active: boolean) => {
    ref.toggleAttribute('data-note-active', active);
    note.toggleAttribute('data-note-active', active);
  };
  const hasKeyboardFocus = (target: EventTarget | null) =>
    target instanceof Element && target.matches(':focus-visible') && (ref.contains(target) || note.contains(target));

  for (const el of [ref, note]) {
    el.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'touch') return;
      hovered = true;
      mark(true);
    });
    el.addEventListener('pointerleave', () => {
      hovered = false;
      mark(hasKeyboardFocus(document.activeElement));
    });
    el.addEventListener('focusin', (event) => mark(hovered || hasKeyboardFocus(event.target)));
    el.addEventListener('focusout', (event) => mark(hovered || hasKeyboardFocus(event.relatedTarget)));
  }
}

function initSidenotes(): void {
  const content = document.querySelector('.post-content') as HTMLElement | null;
  if (!content) return;

  const footnotesSection = content.querySelector<HTMLElement>(
    'section[data-footnotes], section.footnotes'
  );
  if (!footnotesSection) return;
  enableEndnoteReturns(footnotesSection);
  // A citation inside another endnote must remain a visible return target.
  if (footnotesSection.querySelector('a[data-footnote-ref]')) return;

  const refs = Array.from(
    content.querySelectorAll<HTMLAnchorElement>('a[data-footnote-ref]')
  );
  if (refs.length === 0) return;

  content.style.position = 'relative';
  const rail = document.createElement('div');
  rail.className = 'sidenote-rail';
  rail.hidden = true;
  content.append(rail);

  const sidenotes: { ref: HTMLAnchorElement; aside: HTMLElement; footnote: HTMLElement; clone: HTMLElement }[] = [];

  function buildSidenotes(content: HTMLElement): void {
    const fragment = document.createDocumentFragment();
    refs.forEach((ref) => {
      const href = ref.getAttribute('href');
      if (!href) return;

      const footnote = document.getElementById(href.slice(1));
      if (!footnote) return;

      const body = footnote.querySelector(':scope > .footnote-body');
      const back = footnote.querySelector<HTMLAnchorElement>(':scope > a[data-footnote-backref]');
      if (!body || !back) return;
      const clone = body.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));

      const aside = document.createElement('aside');
      aside.className = 'sidenote';
      aside.setAttribute('role', 'note');
      const num = ref.textContent || '';
      const refAnchor = ref.id || ref.closest('sup')?.id || back.hash.slice(1);
      const number = back.cloneNode(true) as HTMLAnchorElement;
      number.removeAttribute('data-footnote-backref');
      number.className = 'sidenote-number';
      aside.append(number, clone);

      // Clicking the sidenote's NUMBER — or its superscript marker in the
      // text — copies a deep link to the reference point. The note's text
      // itself stays inert so selecting/reading never triggers a copy.
      if (refAnchor) {
        aside.id = `sidenote-${refAnchor}`;
        number.setAttribute('href', `#${refAnchor}`);
        number.setAttribute('aria-label', `Copy link to footnote ${num}`);
        number.setAttribute('title', 'Click to copy a link to this note');
        number.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          copySectionLink(refAnchor);
        });
        ref.addEventListener('click', (e) => {
          // Only when sidenotes are displayed; on narrow layouts the marker
          // keeps its normal jump-to-footnote behavior.
          if (!content.classList.contains('has-sidenotes')) return;
          e.preventDefault();
          copySectionLink(refAnchor);
        });
      }

      linkHighlight(ref, aside);
      fragment.appendChild(aside);
      sidenotes.push({ ref, aside, footnote, clone });
    });
    rail.appendChild(fragment);
  }

  function layout(): void {
    const contentRect = content!.getBoundingClientRect();
    const rightSpace = document.documentElement.clientWidth - contentRect.right;
    const isWide = rightSpace >= parseFloat(getComputedStyle(rail).width);

    if (isWide && !sidenotes.length) buildSidenotes(content!);
    rail.hidden = !isWide;
    if (isWide !== content!.classList.contains('has-sidenotes')) {
      content!.classList.toggle('has-sidenotes', isWide);
      for (const { ref, aside, footnote, clone } of sidenotes) {
        // Native fragment links should land on the visible copy in either layout.
        const [from, to] = isWide ? [footnote, clone] : [clone, footnote];
        if (from.id) {
          to.id = from.id;
          from.removeAttribute('id');
        }
        if (isWide && aside.id) {
          ref.title = 'Click to copy a link to this note';
          ref.setAttribute('aria-details', aside.id);
        } else {
          ref.removeAttribute('title');
          ref.removeAttribute('aria-details');
        }
      }
    }
    if (!isWide) return;

    // Measure all citations and notes before writing positions so the browser
    // can lay out the article once for the entire batch.
    const contentTop = content!.getBoundingClientRect().top;
    let lastBottom = 0;
    const positions = sidenotes.map(({ aside, ref }) => {
      const marker = ref.closest('sup') ?? ref;
      const top = Math.max(marker.getBoundingClientRect().top - contentTop, lastBottom + 12);
      lastBottom = top + aside.offsetHeight;
      return top;
    });
    sidenotes.forEach(({ aside }, index) => {
      aside.style.top = `${positions[index]}px`;
    });
  }

  layout();

  let timer: ReturnType<typeof setTimeout>;
  window.addEventListener('resize', () => {
    clearTimeout(timer);
    timer = setTimeout(layout, 150);
  });

  window.addEventListener('load', layout);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initSidenotes);
} else {
  initSidenotes();
}
