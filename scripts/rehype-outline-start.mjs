import { EXIT, visit } from 'unist-util-visit';

const marker = 'article-outline-start';
export const outlineBoundary = `<!--${marker}-->`;

// Mark a top-level block boundary so the outline can stick for the whole
// article, even when its first heading is inside a quote or a section.
export default function rehypeOutlineStart() {
  return tree => {
    for (const [index, block] of tree.children.entries()) {
      if (block.type !== 'element' || block.properties.dataFootnotes != null) continue;
      let found = false;
      visit(block, 'element', node => {
        if (/^h[2-6]$/.test(node.tagName) && node.properties.id !== 'footnote-label') {
          found = true;
          return EXIT;
        }
      });
      if (found) {
        tree.children.splice(index + 1, 0, { type: 'comment', value: marker });
        break;
      }
    }
  };
}
