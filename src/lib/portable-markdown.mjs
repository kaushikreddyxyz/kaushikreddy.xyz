import { unified } from 'unified';
import parse from 'remark-parse';
import gfm from 'remark-gfm';
import math from 'remark-math';
import { visit } from 'unist-util-visit';
import { parseFragment } from 'parse5';
import { parseDocument } from 'yaml';

const parser = unified().use(parse).use(gfm).use(math);

export function absolute(ref, base) {
  if (!ref || /^[a-z][\w+.-]*:/i.test(ref)) return ref;
  return new URL(ref, base).href;
}

export function srcset(value, base) {
  return value.replace(/(^|,\s*)([^\s,][^\s]*?)(?=\s|,\s|$)/g,
    (_, prefix, url) => prefix + absolute(url, base));
}

function patch(text, edits) {
  for (const [start, end, value] of edits.sort((a, b) => b[0] - a[0])) {
    text = text.slice(0, start) + value + text.slice(end);
  }
  return text;
}

// Only touch URL values in the site's frontmatter schema. YAML source
// ranges preserve comments, flow-style mappings, and the author's formatting.
function portableFrontmatter(front, base) {
  if (!front) return front;
  const doc = parseDocument(front.slice(0, front.lastIndexOf('---')));
  const edits = [];
  function resolve(node) {
    if (typeof node?.value !== 'string') return;
    const url = absolute(node.value, base);
    if (url === node.value) return;
    const [start, end] = node.range;
    // The parser includes the final line break in block scalar ranges.
    edits.push([start, start + front.slice(start, end).trimEnd().length, JSON.stringify(url)]);
  }
  for (const key of ['portrait', 'pdf']) resolve(doc.get(key, true));
  for (const key of ['social', 'alsoOn']) {
    for (const item of doc.get(key, true)?.items ?? []) resolve(item.get?.('url', true));
  }
  return patch(front, edits);
}

// Attribute-like text in comments, captions and copyable examples is prose.
// Locate actual attributes without serializing the surrounding HTML.
function portableHtml(span, base) {
  const edits = [];
  function walk(node) {
    for (const { name, value } of node.attrs ?? []) {
      if (!['href', 'src', 'srcset', 'poster', 'cite'].includes(name)) continue;
      const loc = node.sourceCodeLocation?.attrs?.[name];
      if (!loc) continue;
      const url = name === 'srcset' ? srcset(value, base) : absolute(value, base);
      if (url === value) continue;
      const safe = url.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
      edits.push([loc.startOffset, loc.endOffset, `${name}="${safe}"`]);
    }
    node.childNodes?.forEach(walk);
  }
  walk(parseFragment(span, { sourceCodeLocationInfo: true }));
  return patch(span, edits);
}

// Patch only destination spans. Re-serializing the AST would rewrite the
// author's math, reference footnotes, fences, indentation and punctuation.
export function portableMarkdown(source, base) {
  const front = source.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/)?.[0] ?? '';
  const body = source.slice(front.length);
  const edits = [];
  visit(parser.parse(body), node => {
    if (!['link', 'image', 'definition', 'html'].includes(node.type)) return;
    const { start, end } = node.position;
    const span = body.slice(start.offset, end.offset);
    if (node.type === 'html') {
      const html = portableHtml(span, base);
      if (span !== html) edits.push([start.offset, end.offset, html]);
      return;
    }
    const dest = absolute(node.url, base);
    if (dest === node.url) return;
    const from = node.type === 'definition' ? span.indexOf(']:') + 2 :
      span.indexOf('](', (node.children?.at(-1)?.position?.end.offset ?? start.offset) - start.offset) + 2;
    const offset = from + span.slice(from).match(/^\s*/)[0].length;
    const target = span.slice(offset);
    const angle = target.startsWith('<');
    let length = angle ? 1 : 0, depth = 0;
    while (length < target.length) {
      const ch = target[length];
      if (ch === '\\' && /[!-\/:-@\[-`{-~]/.test(target[length + 1] ?? '')) {
        length += 2;
        continue;
      }
      if (angle && ch === '>') { length++; break; }
      if (!angle) {
        if (/\s/.test(ch) || (ch === ')' && depth === 0)) break;
        if (ch === ')') depth--;
        if (ch === '(') depth++;
      }
      length++;
    }
    edits.push([start.offset + offset, start.offset + offset + length, '<' + dest + '>']);
  });
  return portableFrontmatter(front, base) + patch(body, edits);
}
