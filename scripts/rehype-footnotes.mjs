import { SKIP, visit } from 'unist-util-visit';

const element = (tagName, properties, children) => ({ type: 'element', tagName, properties, children });
const text = value => ({ type: 'text', value });
const isReference = node => node.tagName === 'a' && node.properties.dataFootnoteRef != null && node.properties.href?.startsWith('#');

// GFM has already resolved labels, inline Markdown and rich note contents.
// Reuse that output, giving each published reference a single destination.
export default function rehypeFootnotes() {
  return tree => {
    const section = tree.children.find(node => node.type === 'element' && node.properties.dataFootnotes != null);
    const list = section?.children.find(node => node.tagName === 'ol');
    if (!list) return;
    list.properties.role = 'list';

    const sources = new Map();
    const firstMarkers = new Map();
    const definitions = new Set(list.children.filter(node => node.tagName === 'li'));
    for (const item of definitions) {
      const id = item.properties.id;
      let first = true;
      visit(item, 'element', (node, index, parent) => {
        if (node.properties.dataFootnoteBackref == null) return;
        if (first) firstMarkers.set(node.properties.href.slice(1), id);
        first = false;
        parent.children.splice(index, 1);
        return [SKIP, index];
      });
      sources.set(id, item);
    }

    const reserved = new Set();
    const claimed = new Set();
    const citations = [];
    visit(tree, 'element', node => {
      const id = node.properties.id;
      if (id) {
        reserved.add(id);
        if (!isReference(node) && !definitions.has(node)) claimed.add(id);
      }
    });
    function uniqueId(base) {
      let id = base;
      for (let n = 2; reserved.has(id); n++) id = `${base}-${n}`;
      reserved.add(id);
      return id;
    }

    function collect(root, ancestors) {
      visit(root, 'element', node => {
        if (node === section) return SKIP;
        if (isReference(node)) citations.push({ ref: node, ancestors });
      });
    }
    collect(tree, []);
    const occurrences = new Map();
    const items = [];
    let previous;
    for (const { ref, ancestors } of citations) {
      const source = ref.properties.href.slice(1);
      const original = sources.get(source);
      if (!original) continue;
      const number = String(items.length + 1);
      const count = (occurrences.get(source) ?? 0) + 1;
      occurrences.set(source, count);
      const preferred = count === 1 ? source : `${source}-${count}`;
      const id = count === 1 && !claimed.has(source) ? source : uniqueId(preferred);
      claimed.add(id);
      let marker = ref.properties.id;
      if (claimed.has(marker) || (firstMarkers.has(marker) && firstMarkers.get(marker) !== source)) {
        marker = uniqueId(marker);
      }
      claimed.add(marker);
      ref.properties.id = marker;
      ref.properties.href = '#' + id;
      ref.children = [text(number)];

      const cycle = ancestors.find(parent => parent.source === source);
      const body = element('div', { className: ['footnote-body'] }, []);
      if (previous === source) {
        body.children = [element('p', {}, [text('Ibid.')])];
      } else if (cycle) {
        // A self-referential note cannot be expanded indefinitely.
        body.children = [element('p', {}, [element('a', { href: '#' + cycle.id }, [text(`See note ${cycle.number}.`)])])];
      } else {
        body.children = structuredClone(original.children);
        if (count > 1) scopeCopiedIds(body, number, uniqueId);
        collect(body, [...ancestors, { source, id, number }]);
      }
      previous = source;
      const back = element('a', {
        href: '#' + marker,
        dataFootnoteBackref: '',
        ariaLabel: `Return to reference ${number}`,
      }, [element('span', { className: ['ui-text'] }, [text(number)])]);
      items.push(element('li', { ...original.properties, id }, [back, body]));
    }
    list.children = items;
  };
}

// Keep links to an authored HTML anchor inside the same copy of a rich note.
function scopeCopiedIds(body, number, uniqueId) {
  const ids = new Map();
  visit(body, 'element', node => {
    const old = node.properties.id;
    if (old && !isReference(node)) {
      const id = uniqueId(`${old}-note-${number}`);
      ids.set(old, id);
      node.properties.id = id;
    }
  });
  if (!ids.size) return;
  visit(body, 'element', ({ properties }) => {
    if (properties.href?.startsWith('#') && ids.has(properties.href.slice(1))) {
      properties.href = '#' + ids.get(properties.href.slice(1));
    }
    for (const key of ['ariaDescribedBy', 'ariaLabelledBy', 'htmlFor', 'headers']) {
      if (Array.isArray(properties[key])) properties[key] = properties[key].map(id => ids.get(id) ?? id);
      else if (ids.has(properties[key])) properties[key] = ids.get(properties[key]);
    }
  });
}
