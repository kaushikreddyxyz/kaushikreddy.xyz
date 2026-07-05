// Copying text that contains rendered math yields the LaTeX source.
//
// Robustness rule: a formula's source is substituted ONLY when the whole
// formula lies inside the selection. Selecting part of a formula (or
// selecting entirely within one) keeps the browser's default behavior —
// a partial yank must never expand into the full source.

function fragmentText(frag: DocumentFragment): string {
  const div = document.createElement('div');
  div.style.cssText =
    'position:fixed;left:-99999px;top:0;white-space:pre-wrap;';
  div.appendChild(frag);
  document.body.appendChild(div);
  const text = div.innerText;
  div.remove();
  return text;
}

// Deterministic full-containment test (Selection.containsNode is
// unreliable across browsers when the selection ends inside a later
// element).
function fullyContains(range: Range, node: Node): boolean {
  const nr = document.createRange();
  nr.selectNode(node);
  return (
    range.compareBoundaryPoints(Range.START_TO_START, nr) <= 0 &&
    range.compareBoundaryPoints(Range.END_TO_END, nr) >= 0
  );
}

document.addEventListener('copy', (e) => {
  const sel = document.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
  const range = sel.getRangeAt(0);
  const katexEls = Array.from(
    document.querySelectorAll<HTMLElement>('.post-content .katex')
  );
  const involved = katexEls.filter((k) => range.intersectsNode(k));
  if (involved.length === 0) return;
  const fully = new Set(involved.filter((k) => fullyContains(range, k)));
  if (fully.size === 0) return; // partial-only selection: default copy

  const frag = range.cloneContents();
  // cloneContents preserves document order, so clones align 1:1 with the
  // intersecting originals.
  const clones = Array.from(frag.querySelectorAll('.katex'));
  clones.forEach((clone, i) => {
    const orig = involved[i];
    if (!orig) return;
    if (fully.has(orig)) {
      const src =
        orig.querySelector('annotation[encoding="application/x-tex"]')
          ?.textContent || clone.textContent || '';
      const display = !!orig.closest('.katex-display');
      clone.replaceWith(
        document.createTextNode(display ? `$$${src.trim()}$$` : `$${src.trim()}$`)
      );
    } else {
      // partially selected formula: keep only its visible glyph text
      clone.querySelectorAll('.katex-mathml').forEach((m) => m.remove());
    }
  });
  frag.querySelectorAll('.copy-rail, .sidenote').forEach((el) => el.remove());

  e.clipboardData?.setData('text/plain', fragmentText(frag));
  e.preventDefault();
});
