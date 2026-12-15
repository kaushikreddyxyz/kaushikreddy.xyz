import assert from 'node:assert/strict';
import { test } from 'node:test';
import { portableMarkdown } from '../src/lib/portable-markdown.mjs';

const base = 'https://example.org/research/nested/study/';

test('portable frontmatter handles nested links without rewriting prose or YAML comments', () => {
  const md = [
    '---',
    'title: "A study of /paths"',
    'authors: ["Jo Fernández", "Lee Park"]',
    'pdf: /papers/study.pdf # authored copy',
    'portrait: "./head shot.jpg"',
    'alsoOn:',
    '  - {kind: pdf, url: "/papers/notes.pdf"}',
    '  - kind: github',
    '    url: https://example.net/code',
    'social:',
    '  - label: Archive',
    '    url: ../archive/',
    'authorNotes: |',
    '  pdf: /example.pdf',
    '---',
    'A [section](#findings).',
  ].join('\r\n');
  const expected = md
    .replace('/papers/study.pdf', '"https://example.org/papers/study.pdf"')
    .replace('./head shot.jpg', base + 'head%20shot.jpg')
    .replace('/papers/notes.pdf', 'https://example.org/papers/notes.pdf')
    .replace('../archive/', '"https://example.org/research/nested/archive/"')
    .replace('(#findings)', '(<' + base + '#findings>)');
  assert.equal(portableMarkdown(md, base), expected);
  assert.equal(portableMarkdown(expected, base), expected);
});

test('a block scalar URL keeps its line break before subsequent metadata', () => {
  const md = '---\nportrait: >-\n  /portrait.webp\ntitle: About\n---\nWelcome.';
  const expected = '---\nportrait: "https://example.org/portrait.webp"\ntitle: About\n---\nWelcome.';
  assert.equal(portableMarkdown(md, base), expected);
});

test('portable HTML keeps comments and copyable examples intact, including inside details', () => {
  const md = [
    '<details><summary>Read more</summary>',
    '<!-- <img src="/unpublished.png"> -->',
    '<span data-copy=\'a href="/example"\'>Copy</span>',
    '<img alt=\'Set src="demo.png" here\' src="/pic.png" srcset="image.png 1x, image2.png 2x">',
    '<a href="?a=1&amp;b=2">Findings</a></details>',
  ].join('\n');
  const expected = md
    .replace('/pic.png', 'https://example.org/pic.png')
    .replace('image.png', base + 'image.png')
    .replace('image2.png', base + 'image2.png')
    .replace('?a=1', base + '?a=1');
  assert.equal(portableMarkdown(md, base), expected);
  assert.equal(portableMarkdown(expected, base), expected);
});
