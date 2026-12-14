import { unified } from 'unified';
import parse from 'remark-parse';
import gfm from 'remark-gfm';
import math from 'remark-math';
import { visit } from 'unist-util-visit';

const parser = unified().use(parse).use(gfm).use(math);

export function absolute(ref, base) {
  if (!ref || /^[a-z][\w+.-]*:/i.test(ref)) return ref;
  return new URL(ref, base).href;
}

export function srcset(value, base) {
  return value.replace(/(^|,\s*)([^\s,][^\s]*?)(?=\s|,\s|$)/g,
    (_, prefix, url) => prefix + absolute(url, base));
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
      const html = span.replace(/<(?![!/])(?:[^>"']|"[^"]*"|'[^']*')+>/g, tag =>
        tag.replace(/(\s(?:href|src|srcset|poster|cite)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
          (match, field, double, single, bare) => {
            const value = double ?? single ?? bare;
            const resolved = /^\s*srcset/i.test(field) ? srcset(value, base) : absolute(value, base);
            if (resolved === value) return match;
            return field + '"' + resolved.replaceAll('"', '&quot;') + '"';
          }));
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
  let result = body;
  for (const [a, b, text] of edits.sort((a, b) => b[0] - a[0])) {
    result = result.slice(0, a) + text + result.slice(b);
  }
  return front.replace(/^(portrait|pdf):\s*["']?(\/[^"'\r\n]+)["']?$/gm,
    (_, key, path) => key + ': "' + absolute(path, base) + '"') + result;
}
