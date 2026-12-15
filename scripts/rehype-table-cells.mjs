import { visit } from 'unist-util-visit';

// The text can use the reading proportions independently of its cell borders.
export default function rehypeTableCells() {
  return tree => visit(tree, 'element', (node, index, parent) => {
    // Keep wide tables scrollable before the article scripts load, too.
    if (node.tagName === 'table') {
      parent.children[index] = {
        type: 'element', tagName: 'div',
        properties: { className: ['table-scroll'] }, children: [node],
      };
    }
    if (node.tagName === 'td' || node.tagName === 'th') {
      node.children = [{
        type: 'element', tagName: 'div',
        properties: { className: ['reading-text'] }, children: node.children,
      }];
    }
  });
}
