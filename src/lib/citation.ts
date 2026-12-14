import type { DocumentInfo } from './catalog';

const escapes: Record<string, string> = {
  '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}',
};
function escapeTex(value: string) {
  return value.replace(/[\\{}$&#%_~^]/g, c => escapes[c] ?? '\\' + c).replace(/\s+/g, ' ');
}

export function bibtex(doc: Pick<DocumentInfo, 'title' | 'authors' | 'url' | 'date'>) {
  const url = new URL(doc.url);
  const year = doc.date?.slice(0, 4);
  // The entire path distinguishes nested slugs and duplicate titles across collections.
  const key = url.pathname.slice(1, -1).replaceAll('/', ':').replaceAll('%', '-') || 'home';
  return [
    `@misc{reddy${year ?? ''}:${key},`,
    `  author = {${doc.authors.map(escapeTex).join(' and ')}},`,
    `  title = {{${escapeTex(doc.title)}}},`,
    ...(year ? [`  year = {${year}},`] : []),
    `  howpublished = {\\url{${url.href}}}`,
    '}',
  ].join('\n');
}
