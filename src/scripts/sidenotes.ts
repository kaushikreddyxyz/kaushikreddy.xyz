import { copySectionLink } from './anchors';

function initSidenotes(): void {
  const content = document.querySelector('.post-content') as HTMLElement | null;
  if (!content) return;

  const footnotesSection = content.querySelector(
    'section[data-footnotes], section.footnotes'
  );
  if (!footnotesSection) return;

  const refs = Array.from(
    content.querySelectorAll<HTMLAnchorElement>('a[data-footnote-ref]')
  );
  if (refs.length === 0) return;

  content.style.position = 'relative';

  const sidenotes: HTMLElement[] = [];

  refs.forEach((ref) => {
    const href = ref.getAttribute('href');
    if (!href) return;

    const footnote = document.getElementById(href.slice(1));
    if (!footnote) return;

    const clone = footnote.cloneNode(true) as HTMLElement;
    clone
      .querySelectorAll('a[data-footnote-backref]')
      .forEach((el) => el.remove());
    clone.removeAttribute('id');

    const aside = document.createElement('aside');
    aside.className = 'sidenote';
    aside.setAttribute('role', 'note');
    aside.innerHTML = clone.innerHTML;

    // Prepend footnote number into first paragraph (or directly)
    const num = ref.textContent || '';
    const numSpan = document.createElement('span');
    numSpan.className = 'sidenote-number';
    numSpan.textContent = `${num}. `;

    const firstP = aside.querySelector('p');
    if (firstP) {
      firstP.prepend(numSpan);
    } else {
      aside.prepend(numSpan);
    }

    // Clicking the sidenote's NUMBER — or its superscript marker in the
    // text — copies a deep link to the reference point. The note's text
    // itself stays inert so selecting/reading never triggers a copy.
    const refAnchor = ref.id || ref.closest('sup')?.id || '';
    if (refAnchor) {
      numSpan.setAttribute('title', 'Click to copy a link to this note');
      numSpan.addEventListener('click', (e) => {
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
      ref.setAttribute('title', 'Click to copy a link to this note');
    }

    content.appendChild(aside);
    sidenotes.push(aside);
  });

  function layout(): void {
    const vw = window.innerWidth;
    const contentRect = content!.getBoundingClientRect();
    const rightSpace = vw - contentRect.right;
    // Need ~14rem (224px) for sidenote column + gap
    const isWide = rightSpace >= 224;

    content!.classList.toggle('has-sidenotes', isWide);

    if (!isWide) return;

    const contentDocTop = contentRect.top + window.scrollY;
    let lastBottom = 0;

    sidenotes.forEach((aside, i) => {
      const ref = refs[i];
      if (!ref) return;

      const sup = ref.closest('sup');
      if (!sup) return;

      const supDocTop = sup.getBoundingClientRect().top + window.scrollY;
      let top = supDocTop - contentDocTop;

      // Push down if overlapping previous sidenote
      if (top < lastBottom + 12) {
        top = lastBottom + 12;
      }

      aside.style.top = `${top}px`;
      lastBottom = top + aside.offsetHeight;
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
