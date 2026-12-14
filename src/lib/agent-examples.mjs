// Both guides use live examples, even with no articles or no tags.
export function agentExamples(posts) {
  const ordered = [...posts].sort((a, b) =>
    Number(a.sample) - Number(b.sample) || (b.date ?? '').localeCompare(a.date ?? ''));
  const example = ordered.find(post => post.date) ?? ordered[0];
  const tag = ordered.flatMap(post => post.tags).find(t => t.trim() && t.length <= 512);
  const query = Array.from(example.title.trim() || example.authors[0]).slice(0, 64).join('').trim();
  const list = '/api/posts.json';
  const search = '/api/search.json?' + new URLSearchParams({ q: query });
  return { example, query, links: [
    ['Browse all', list],
    ['Filter by collection', list + '?' + new URLSearchParams({ collection: example.collection })],
    ...(tag ? [['Filter by tag', list + '?' + new URLSearchParams({ tag, sort: 'newest', limit: '3' })]] : []),
    ['Search sections', search],
    ['Match a literal phrase', search + '&mode=exact'],
  ] };
}
