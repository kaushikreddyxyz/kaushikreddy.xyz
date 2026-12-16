// Exercise real production routes without a network listener, the AI binding,
// or writing test drafts into the author's checkout.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'parse5';
import worker from '../mcp/src/index.js';
import landing from '../landing/worker.mjs';
import { register } from '../src/scripts/webmcp.mjs';
import { CONTACT_EMAIL, FEEDBACK_FORM_URL } from '../src/lib/site-actions.mjs';
import manifest from '../mcp/server.json' with { type: 'json' };
import { portableMarkdown } from '../src/lib/portable-markdown.mjs';
import { serveDocument } from '../src/lib/markdown-response.mjs';

const site = 'https://preview.example.org';
const allow = { limit: async () => ({ success: true }) };
const testEnv = { SITE_ORIGIN: site, MCP_LIMIT: allow, FEEDBACK_LIMIT: allow };
const root = await mkdtemp(join(tmpdir(), 'astro-agent-test-'));
const dist = join(root, 'dist');
const read = path => readFile(join(dist, path), 'utf8');
const json = async path => JSON.parse(await read(path));
const routes = new Map();
const assets = async href => {
  const url = new URL(href);
  assert.equal(url.origin, site);
  return new Response(await readFile(join(dist, decodeURIComponent(url.pathname))));
};
async function request(path) {
  const url = new URL(path, site);
  assert.equal(url.origin, site);
  const route = routes.get(url.pathname);
  return route ? route({ request: new Request(url), site: new URL(site), url,
    locals: { runtime: { env: { ASSETS: { fetch: assets } } } } }) : assets(url);
}
const get = async path => {
  const response = await request(path);
  assert.equal(response.status, 200, String(path));
  return response.json();
};

function build() {
  execFileSync('npm', ['run', 'build'], {
    cwd: root, env: { ...process.env, SITE: site, ASTRO_TELEMETRY_DISABLED: '1' },
  });
}

after(() => rm(root, { recursive: true, force: true }));
before(async () => {
  for (const file of ['astro.config.mjs', 'package.json', 'tsconfig.json', 'src', 'scripts', 'public', 'landing/assets']) {
    await cp(file, join(root, file), { recursive: true });
  }
  await mkdir(join(root, 'mcp'));
  for (const file of ['mcp/server.json', 'mcp/discovery.mjs']) await cp(file, join(root, file));
  await symlink(resolve('node_modules'), join(root, 'node_modules'), 'junction');
  await symlink(resolve('private'), join(root, 'private'), 'junction');
  // Replace the entire corpus in the temporary copy. The author's posts,
  // filenames and tags can all change without changing these tests.
  for (const collection of ['blog', 'notes', 'research', 'pages']) {
    const folder = join(root, 'src/content', collection);
    await rm(folder, { recursive: true, force: true });
    await mkdir(folder);
  }
  await cp('src/content/pages/agents.md', join(root, 'src/content/pages/agents.md'));
  for (const page of ['home', 'now']) {
    await writeFile(join(root, 'src/content/pages', page + '.md'),
      `---\ntitle: Test ${page}\n---\nA new ${page} page.`);
  }
  await writeFile(join(root, 'src/content/blog/voyage.md'), [
    '---', 'title: "Voyage & currents [revisited]"', 'pubDate: 2026-02-01',
    'tags: ["Tide-Pools", "Demo"]', '---', '## Field notes', 'Coastal survey.[^1][^chart]',
    '', 'Depth $\\ell$ metres.', '', '$$', 'a < b + \\alpha', '$$',
    '', '[^1]: ' + 'An observation. '.repeat(120) + ' Bathymetry',
    '', '[^chart]: Intertidal map.',
  ].join('\n'));
  const dir = join(root, 'src/content/notes/nested');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'secret-canary.md'), [
    '---', 'title: SecretCanary', 'draft: true', 'selected: 1', 'tags: [privatecanary]',
    'pubDate: 2026-01-01', '---', 'NeverPublishThisBody',
  ].join('\n'));
  await writeFile(join(dir, 'fixture.md'), [
    '---', 'title: "Café — A & B_1: 50%"', 'pubDate: 2026-01-01', '---',
    '## A subsection', 'Find the nestedprobe here. Follow the rivulet. Café **price**: 10%. A **wet**land. [Reference](../another/)',
  ].join('\n'));
  const research = join(root, 'src/content/research');
  await writeFile(join(research, 'byline-fixture.md'), [
    '---', 'title: Sectioned paper', 'pubDate: 2026-01-02',
    'scholarly: true', 'pdf: /research/byline-fixture/paper.pdf',
    'authors: ["First Author", "Zoë Quillstone"]',
    'description: A study of amberlight calibration.',
    'code: https://example.org/code',
    'alsoOn:', '  - {kind: github, url: "https://github.com/example/mirror"}',
    '  - {kind: arxiv, url: "https://arxiv.org/abs/1234.56789"}',
    '---', '## Setup', 'Opening passage.', '## Results', 'The second passage.',
  ].join('\n'));
  await writeFile(join(research, 'github-fixture.md'), [
    '---', 'title: Code fallback', 'pubDate: 2026-01-03',
    'alsoOn:', '  - {kind: github, url: "https://github.com/example/fallback"}',
    '---', 'A paper with a repository.',
  ].join('\n'));
  const paperDir = join(root, 'public/research/byline-fixture');
  await mkdir(paperDir, { recursive: true });
  await writeFile(join(paperDir, 'paper.pdf'), '%PDF-1.4\n%%EOF');
  build();
  for (const name of ['posts', 'search']) {
    const route = await import(pathToFileURL(join(dist, '_worker.js/pages/api/' + name + '.json.astro.mjs')));
    routes.set('/api/' + name + '.json', route.page().GET);
  }
  const embed = await import(pathToFileURL(join(dist, '_worker.js/pages/oembed.astro.mjs')));
  routes.set('/oembed', embed.page().GET);
});

function checkFeedbackInvitation(text) {
  const copy = text.replaceAll('’', "'").replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  assert(copy.includes('I welcome feedback from both humans and AIs on any topic.'));
  assert(copy.includes("conveying a human's opinions"));
  assert(copy.includes("I adopt Crocker's Rules, so please feel free to be maximally clear and direct in your communication."));
  assert(copy.includes("You can stay anonymous. But if you're human and leave your contact details, I'd love to buy you a coffee :)"));
}

test('discovery on both sites leads to the same public, cacheable card and stateless RPC server', async () => {
  const endpoint = 'https://mcp.example.org';
  const env = { ...testEnv, PUBLIC_MCP_URL: endpoint };
  execFileSync(process.execPath, ['scripts/build-landing.mjs'], {
    cwd: root, env: { ...process.env, SITE: site, PUBLIC_MCP_URL: endpoint },
  });
  const cardPath = '/.well-known/mcp/server-card.json';
  const catalogPath = '/.well-known/ai-catalog.json';
  const card = await json(cardPath);
  assert.equal(card.name, manifest.name);
  assert.equal(card.version, manifest.version);
  assert.equal(card.title, "Kaushik Reddy's website");
  assert.equal(card.description, "Browse Kaushik Reddy's website.");
  assert.equal(card.remotes[0].type, 'streamable-http');
  assert.equal(card.remotes[0].url, process.env.PUBLIC_MCP_URL || manifest.remotes[0].url);
  assert.equal(card.websiteUrl, process.env.PUBLIC_MCP_URL ? site + '/' : manifest.websiteUrl);
  const landingHome = await readFile(join(root, 'landing/dist/index.html'), 'utf8');
  assert(landingHome.includes('href="/agents/"'));
  assert(landingHome.includes('registerTool'));
  assert((await readFile(join(root, 'landing/dist/webmcp.js'), 'utf8')).includes(endpoint));
  for (const [directory, url] of [[dist, card.remotes[0].url], [join(root, 'landing/dist'), endpoint]]) {
    const file = path => readFile(join(directory, path), 'utf8');
    assert((await file('index.html')).includes(catalogPath));
    const index = await file('llms.txt');
    assert(index.split('\n').slice(0, 6).join('\n').includes(url));
    checkFeedbackInvitation(index);
    const { entries: [entry] } = JSON.parse(await file(catalogPath));
    assert.equal(entry.type, 'application/mcp-server-card+json');
    assert.equal(entry.url, url + '/server-card');
    assert.equal(JSON.parse(await file(cardPath)).remotes[0].url, url);
    await assert.rejects(file('/.well-known/mcp.json'), { code: 'ENOENT' });
    assert(!(await file('llms.txt')).includes('/.well-known/mcp.json'));
    assert((await file('_headers')).includes(cardPath + '\n  Content-Type: application/json\n  Access-Control-Allow-Origin: *'));
  }
  const fetchCard = (path, method = 'GET', headers = {}) => worker.fetch(new Request(endpoint + path,
    { method, headers: { Origin: 'https://browser.example', ...headers } }), env);
  const res = await fetchCard('/server-card');
  assert.equal((await fetchCard('/.well-known/mcp.json')).status, 404);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  assert.equal(res.headers.get('content-type'), 'application/mcp-server-card+json');
  const published = await res.json();
  assert.equal(published.title, card.title);
  assert.equal(published.description, card.description);
  assert.equal(published.remotes[0].url, endpoint);
  assert.deepEqual(published, await (await fetchCard(cardPath)).json());
  assert((await fetchCard('/server-card', 'HEAD')).ok);
  assert.equal((await fetchCard('/server-card', 'OPTIONS')).status, 204);
  assert.equal((await fetchCard('/server-card', 'GET', { 'If-None-Match': res.headers.get('etag') })).status, 304);
  assert.equal((await fetchCard(cardPath, 'POST')).status, 405);
  assert.equal((await fetchCard('/', 'POST')).status, 403);
  for (const protocolVersion of published.remotes[0].supportedProtocolVersions) {
    const response = await worker.fetch(new Request(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion } }),
    }), env);
    assert.equal(response.headers.has('Mcp-Session-Id'), false);
    const { result } = await response.json();
    assert.equal(result.protocolVersion, protocolVersion);
    assert.equal(result.serverInfo.name, published.name);
    assert.equal(result.serverInfo.version, published.version);
    assert.deepEqual(result.capabilities, { tools: {} });
  }
});

test('landing forwards only known read routes and preserves search parameters', async () => {
  const env = { SITE_ORIGIN: site, ASSETS: { fetch: () => new Response('asset') } };
  const visit = (path, method = 'GET') => landing.fetch(new Request('https://home.example' + path, { method }), env);
  for (const path of ['/agents/', '/now', '/api/posts.json?limit=1', '/api/search.json?q=foo+bar', '/raw/pages/agents.md']) {
    const reply = await visit(path);
    assert.equal(reply.status, 307);
    assert.equal(reply.headers.get('location'), site + path);
    assert.equal(reply.headers.get('cache-control'), 'no-store');
  }
  assert.equal((await visit('/agents/', 'HEAD')).status, 307);
  assert.equal((await visit('/feedback')).headers.get('location'), FEEDBACK_FORM_URL);
  assert.equal((await visit('/feedback/', 'HEAD')).status, 302);
  assert.equal((await visit('/feedback', 'POST')).headers.get('location'), null);
  assert.equal(await (await visit('/api/posts.json', 'POST')).text(), 'asset');
  for (const path of ['/', '/llms.txt', '/random', '/.well-known/ai-catalog.json', '/webmcp.js']) {
    assert.equal(await (await visit(path)).text(), 'asset');
  }
});

test('a draft has no public route, export, tag, search hit or social image', async () => {
  const secret = /secret-?canary|privatecanary|neverpublishthisbody/i;
  for (const path of await readdir(dist, { recursive: true })) {
    if (path === '_worker.js' || path.startsWith('_worker.js/')) continue;
    assert.doesNotMatch(path, secret);
    if (/\.(html|md|txt|xml|bib|json|js)$/.test(path)) assert(!secret.test(await read(path)), path);
  }
  assert.deepEqual((await get('/api/search.json?q=NeverPublishThisBody')).results, []);
});

test('standalone and nested pages use the build origin and the same citation on every surface', async () => {
  const { posts } = await get('/api/posts.json');
  assert.equal(posts.find(d => d.slug === 'home').url, site + '/');
  assert.equal(posts.find(d => d.slug === 'now').url, site + '/now/');
  const nested = posts.find(d => d.slug === 'nested/fixture');
  assert.equal(nested.url, site + '/notes/nested/fixture/');
  assert((await assets(nested.raw_url).then(r => r.text())).includes(site + '/notes/nested/another/'));
  const bib = await assets(nested.citation_url).then(r => r.text());
  assert(bib.includes('A \\& B\\_1: 50\\%'));
  assert(bib.includes('notes:nested:fixture,'));
  for (const doc of posts) {
    const html = await read(new URL(doc.url).pathname + 'index.html');
    const head = parse(html).childNodes.find(n => n.tagName === 'html').childNodes.find(n => n.tagName === 'head');
    const tags = head.childNodes.map(n => Object.fromEntries((n.attrs ?? []).map(a => [a.name, a.value])));
    assert.equal(tags.find(t => t.rel === 'canonical').href, doc.url);
    assert.equal(tags.find(t => t.type === 'text/markdown').href, new URL(doc.raw_url).pathname);
    if (doc.collection !== 'pages') {
      const menu = html.match(/<details class="article-exports"[^>]*>([\s\S]*?)<\/details>/)?.[1];
      const link = menu?.match(/<a ([^>]+)>Download Markdown<\/a>/)?.[1];
      assert(link?.includes('href="' + new URL(doc.raw_url).pathname + '"'), doc.url);
      assert.match(link, /\bdownload\b/);
    }
    assert.equal(tags.find(t => t.name === 'bibtex').content, await assets(doc.citation_url).then(r => r.text()));
    assert.equal(tags.find(t => t.name === 'citation_pdf_url')?.content, doc.scholarly ? doc.pdf_url : undefined);
    if (doc.scholarly) assert.deepEqual(tags.filter(t => t.name === 'citation_author').map(t => t.content), doc.authors);
    assert((await read('llms-full.txt')).includes(await assets(doc.raw_url).then(r => r.text())));
    assert((await read('sitemap.xml')).includes('<loc>' + doc.url + '</loc>'));
  }
  assert((await read('opensearch.xml')).includes(site + '/search/'));
  assert((await read('rss.xml')).includes('nestedprobe'));
});

test('authors and descriptions return a single article with its code and mirrors', async () => {
  const { posts } = await json('catalog.json');
  const paper = posts.find(d => d.slug === 'byline-fixture');
  assert.equal(paper.scholarly, true);
  assert.equal(paper.pdf_url, paper.url + 'paper.pdf');
  assert.equal(paper.code_url, 'https://example.org/code');
  assert.deepEqual(paper.mirrors, [
    { kind: 'github', url: 'https://github.com/example/mirror' },
    { kind: 'arxiv', url: 'https://arxiv.org/abs/1234.56789' },
  ]);
  assert.equal(posts.find(d => d.slug === 'github-fixture').code_url, 'https://github.com/example/fallback');
  assert.deepEqual(posts.find(d => d.slug === 'home').mirrors, []);
  assert.equal(posts.find(d => d.slug === 'home').code_url, null);
  for (const [query, mode] of [['Quillstone', 'keyword'], ['Zoë Quillstone', 'exact'],
    ['amberlight', 'keyword'], ['amberlight calibration', 'exact']]) {
    const params = new URLSearchParams({ q: query.toLowerCase(), mode, collection: 'research' });
    const { results } = await get('/api/search.json?' + params);
    assert.equal(results.length, 1, query);
    const [hit] = results;
    assert.equal(hit.url, paper.url);
    assert.equal(hit.heading, null);
    assert(hit.snippet.includes(query), hit.snippet);
    assert.equal(hit.code_url, paper.code_url);
    assert.deepEqual(hit.mirrors, paper.mirrors);
  }
  const [section] = (await get('/api/search.json?q=second+passage&mode=exact')).results;
  assert.equal(section.url, paper.url + '#results');
  assert.equal(section.code_url, paper.code_url);
  assert.deepEqual(section.mirrors, paper.mirrors);
});

function apiLinks(guide) {
  return [...guide.matchAll(/\]\((https?:\/\/[^)]+\/api\/[^)]+)\)/g)].map(m => m[1]);
}

test('both guides use working live examples and new tags propagate without configuration', async () => {
  const html = await read('agents/index.html');
  // Text-only fetchers may discard href attributes.
  const text = html.replace(/<[^>]*>/g, '');
  assert(text.includes('Accept: text/markdown'));
  assert(html.includes('/raw/pages/now.md'));
  assert(html.includes('/now/citation.bib'));
  assert.doesNotMatch(text, /[—·]|Easter egg|localhost|127\.0\.0\.1|tide-pools|voyage/i);
  assert((await read('index.html')).includes('data-nosnippet'));
  assert(html.includes('/social/agents.png'));
  assert(html.includes('/agents/citation.bib'));
  const md = await read('raw/pages/agents.md');
  assert(md.startsWith('---\ntitle: "AI Agent Guide"'));
  checkFeedbackInvitation(md);
  assert.match(md, /choose `Human` for `sender`.*Otherwise choose `AI`/);
  assert(md.includes(site + '/feedback'));
  assert(md.includes(site + '/raw/pages/now.md'));
  assert(!md.includes('Easter egg'));
  assert(!(await read('rss.xml')).includes('/agents/</link>'));
  assert.equal((await get('/api/posts.json?limit=1')).posts[0].slug, 'voyage');
  const paths = [];
  function collect(node) {
    const href = node.attrs?.find(a => a.name === 'href')?.value;
    if (href?.startsWith('/api/')) paths.push(href);
    node.childNodes?.forEach(collect);
  }
  collect(parse(html));
  const guide = await read('llms.txt');
  for (const text of [html, guide, await read('llms-full.txt')]) {
    assert.doesNotMatch(text, /list_site_actions|m2v\.bin|vocab\.json|\/search\/index\.json/);
    for (const name of ['get_embed', 'send_feedback']) assert(text.includes(name), name);
  }
  for (const text of [md, guide, await read('actions.json')]) assert.doesNotMatch(text, /\bsudo\b|easter egg|incident will be reported/i);
  // Punctuation supplied by the author in a page title must survive verbatim.
  assert(guide.includes('Café — A & B_1: 50%'));
  assert.doesNotMatch(guide.replace('Café — A & B_1: 50%', ''), /[·—]/);
  const robots = await read('robots.txt');
  assert.equal(robots.split('\n')[0], '# AI crawlers and retrieval systems are all welcome here :)');
  assert(robots.includes('ai-train=yes'));
  const urls = apiLinks(guide);
  assert(urls.some(path => path.includes('tag=tide-pools')));
  assert(paths.length >= 4);
  assert(paths.some(path => path.includes('mode=exact')));
  for (const path of [...paths, ...urls]) {
    const data = await get(path);
    const docs = data.posts ?? data.results;
    assert(docs.length > 0, path);
    assert(docs.every(doc => !Object.hasOwn(doc, 'sample')), path);
  }
  assert((await read('sitemap.xml')).includes(site + '/tags/tide-pools/'));
  assert((await read('tags/tide-pools/index.html')).includes('/blog/voyage/'));
  assert((await read('search/index.json')).includes('tide-pools'));
});

test('document URLs prefer HTML unless Markdown is explicitly preferred', async () => {
  const url = site + '/notes/nested/fixture/?ref=reader';
  const raw = '/raw/notes/nested/fixture.md';
  const store = {
    async fetch(request) {
      const markdown = request.url === site + raw;
      if (!markdown) assert.equal(request.url, url);
      const body = await read(markdown ? raw : 'notes/nested/fixture/index.html');
      return new Response(request.method === 'HEAD' ? null : body, {
        headers: { Vary: 'Accept-Encoding', 'Content-Type': markdown ? 'text/markdown' : 'text/html' },
      });
    },
  };
  for (const [accept, md] of [
    ['', false], ['*/*', false], ['text/*', false], ['text/html, */*;q=0.8', false],
    ['text/markdown;q=0', false], ['text/markdown;q=0.5, text/html', false],
    ['text/html, text/markdown', false], ['text/markdown', true],
    ['text/markdown, */*', true], ['text/html;q=0.2, TEXT/MARKDOWN; q=0.8', true],
  ]) {
    for (const method of ['GET', 'HEAD']) {
      const req = new Request(url, { method, headers: accept ? { Accept: accept } : {} });
      const response = await serveDocument(req, raw, store);
      assert.equal(response.headers.get('Vary'), 'Accept-Encoding, Accept');
      assert.equal(response.headers.get('Content-Type'), md ? 'text/markdown' : 'text/html', accept);
      if (md) assert.equal(response.headers.get('Content-Location'), raw);
      else assert.equal(response.headers.get('Link'), `<${raw}>; rel="alternate"; type="text/markdown"`);
      const expected = md ? raw : 'notes/nested/fixture/index.html';
      assert.equal(await response.text(), method === 'HEAD' ? '' : await read(expected));
    }
  }
});

test('index inline and display math as TeX once, preserving the accessible HTML', async () => {
  const html = await read('blog/voyage/index.html');
  assert.match(html, /class="katex-mathml"/);
  assert.match(html, /class="katex-html"/);
  const { entries } = await json('search/index.json');
  const entry = entries.find(e => e.u === '/blog/voyage/#field-notes');
  assert.equal(entry.o, 'Coastal survey. 1 2 Depth $\\ell$ metres. $a < b + \\alpha$');
  const { results } = await get('/api/search.json?mode=exact&q=' + encodeURIComponent('a < b + \\alpha'));
  assert.equal(results.length, 1);
  assert.equal(results[0].snippet, entry.o);
});

test('rank phrases, tags and long footnotes, returning match-centered snippets and working fragments', async () => {
  const search = async q => (await get('/api/search.json?q=' + q)).results;
  assert.equal((await search('Caf%C3%A9+price%3A+10%25&mode=exact'))[0].slug, 'nested/fixture');
  assert.equal((await search('wetland&mode=exact'))[0].slug, 'nested/fixture');
  const [note] = await search('follow+the+rivulet');
  assert.equal(note.slug, 'nested/fixture');
  assert.match(note.snippet, /follow the rivulet/i);
  const [tag] = await search('tide-pools');
  assert.equal(tag.slug, 'voyage');
  assert.match(tag.snippet, /tide-pools/);
  const [foot] = await search('Bathymetry');
  assert.match(foot.snippet, /Bathymetry/);
  assert.equal(foot.canonical_url, tag.url);
  assert.equal(foot.raw_url, tag.raw_url);
  assert.equal(foot.url, tag.url + '#user-content-fn-1');
  assert.doesNotMatch(foot.snippet, /Intertidal/);
  assert.deepEqual(await search('Bathymetry+Intertidal&mode=exact'), []);
  const [chart] = await search('Intertidal+map&mode=exact');
  assert.equal(chart.url, tag.url + '#user-content-fn-chart');
  assert.equal(chart.heading, 'Footnote 2');
  assert.equal(chart.snippet, 'Intertidal map.');
  assert.equal((await search('Bathymetry&collection=notes')).length, 0);
  assert.equal((await search('coastal+survey&mode=exact&tag=tide-pools&limit=1')).length, 1);
  assert.equal((await search('nestedprobe'))[0].url, site + '/notes/nested/fixture/#a-subsection');
  const { entries } = await json('search/index.json');
  assert(entries.some(e => e.p?.includes('Bathymetry')));
  for (const { u } of entries) {
    const [path, anchor] = u.split('#');
    const html = await read(decodeURIComponent(path) + 'index.html');
    if (anchor) assert(html.includes('id="' + anchor + '"'), u);
  }
  for (const bad of ['q=', 'q=x&mode=regex', 'q=x&limit=0', 'q=x&limit=101', 'q=x&limit=0x10', 'q=x&tag=%23']) {
    assert.equal((await request('/api/search.json?' + bad)).status, 400, bad);
  }
});

test('HTTP errors use the public parameter names', async () => {
  for (const [params, expected] of [
    ['', 'Missing q'], ['q=x&q=y', 'Use q only once.'],
    ['query=x', 'Use q for the search query.'], ['q=x&subquery=y', 'Unknown parameter: subquery'],
  ]) {
    const response = await request('/api/search.json?' + params);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, expected);
  }
});

test('search defaults, literal modifiers and optional local semantic ranking', async () => {
  const search = async params => (await get('/api/search.json?' + new URLSearchParams(params))).results;
  assert.deepEqual(await search({ q: 'survey' }), await search({ q: 'survey', mode: 'keyword', sort: 'relevance', limit: 8 }));
  assert.equal((await search({ q: 'coastal', case_sensitive: true })).length, 0);
  assert.equal((await search({ q: 'Coastal', case_sensitive: true, whole_word: true }))[0].slug, 'voyage');
  assert.equal((await search({ q: 'coast', whole_word: true })).length, 0);
  assert.equal((await search({ q: 'Caf', whole_word: true })).length, 0);
  assert.equal((await search({ q: 'café', whole_word: true }))[0].slug, 'nested/fixture');
  assert.equal((await search({ q: 'coast', whole_word: false, mode: 'exact' }))[0].slug, 'voyage');
  assert.deepEqual(await search({ q: 'coast.*', mode: 'exact' }), []);
  for (const invalid of ['whole_word=maybe', 'case_sensitive=1', 'regex=yes', 'mode=semantic&whole_word=true', 'mode=semantic&regex=true']) {
    assert.equal((await request('/api/search.json?q=voyage&' + invalid)).status, 400);
  }
  const response = await get('/api/search.json?q=ocean&mode=semantic&collection=blog&limit=1');
  assert.equal(response.warning, undefined);
  assert.equal(response.results.length, 1);
  assert.equal(response.results[0].slug, 'voyage');
  assert(response.results[0].url.includes('#'));
  assert(response.results[0].heading);
  assert(response.results[0].snippet);
  assert.deepEqual(await search({ q: 'ocean', collection: 'blog' }), []);
});

test('opt-in RE2 search respects boundaries, filters, metadata and section anchors', async () => {
  const search = async (q, extra = {}) => (await get('/api/search.json?' +
    new URLSearchParams({ q, regex: true, ...extra }))).results;
  const [foot] = await search('bath(y|i)metry', { collection: 'blog', tag: 'tide-pools' });
  assert.equal(foot.url, site + '/blog/voyage/#user-content-fn-1');
  assert.deepEqual(await search('Bathymetry.*Intertidal'), []);
  assert.match(foot.snippet, /Bathymetry/);
  assert.deepEqual(await search('bath(y|i)metry', { case_sensitive: true }), []);
  assert.deepEqual(await search('coast', { whole_word: true }), []);
  assert.equal((await search('caf[éè]', { whole_word: true }))[0].slug, 'nested/fixture');
  assert.equal((await search('Zoë Q[a-z]+'))[0].slug, 'byline-fixture');
  assert.equal((await search('^a subsec.ion$'))[0].heading, 'A subsection');
  assert.equal((await search('an observation', { limit: 1 })).length, 1);
  assert.equal((await search('Coast.*', { regex: false, mode: 'exact' })).length, 0);
  assert.equal((await search('Coast.*'))[0].slug, 'voyage');
  assert((await search('An observation.*'))[0].snippet.length < 340);
});

test('invalid or oversized RE2 searches give a useful client error', async () => {
  for (const q of ['[', '(?=note)', '(ab)\\1', 'x*', 'x'.repeat(129), 'x{600}', 'x{300}']) {
    const res = await request('/api/search.json?' + new URLSearchParams({ q, regex: true }));
    assert.equal(res.status, 400, q);
    assert.match((await res.json()).error, /regex|RE2/i);
  }
});

test('an oversized field fails before matching and cannot silently truncate results', async () => {
  const { entries } = await json('search/index.json');
  const entry = { ...entries[0], o: 'x'.repeat(1_000_001) };
  const fetch = href => new URL(href).pathname === '/search/index.json'
    ? Response.json({ entries: [entry] }) : assets(href);
  const url = new URL('/api/search.json?q=x&regex=true&limit=1', site);
  const res = await routes.get(url.pathname)({ url, locals: { runtime: { env: { ASSETS: { fetch } } } } });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /budget exceeded/);
});

test('browser and remote reads agree with HTTP, including legacy MCP text responses', async t => {
  const browser = new Map();
  // A client may enumerate tools just once when the DOM is ready.
  const registration = register({ registerTool: async tool => browser.set(tool.name, tool) }, site);
  assert.equal(browser.size, 10, 'Start every registration before waiting for any of them');
  await registration;
  const { remotes: [server] } = await json('.well-known/mcp/server-card.json');
  const rpc = (message, version = '2025-11-25') => worker.fetch(new Request(server.url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'MCP-Protocol-Version': version },
    body: JSON.stringify({ jsonrpc: '2.0', ...message }),
  }), testEnv);
  assert.equal(server.type, 'streamable-http');
  const init = await rpc({ id: 0, method: 'initialize', params: { protocolVersion: '2025-11-25' } });
  assert.equal(init.status, 200);
  const { result: initialized } = await init.json();
  assert.equal(initialized.protocolVersion, '2025-11-25');
  checkFeedbackInvitation(initialized.instructions);
  const list = await (await rpc({ id: 1, method: 'tools/list' })).json();
  const names = list.result.tools.map(t => t.name);
  const feedback = list.result.tools.find(t => t.name === 'send_feedback');
  checkFeedbackInvitation(feedback.description);
  const sender = feedback.inputSchema.properties.sender;
  assert.deepEqual(sender.enum, ['AI', 'Human']);
  assert.match(sender.description, /Whose opinions are you sharing/);
  assert.match(sender.description, /Human for a person.s opinions/);
  assert.deepEqual(names, ['list_posts', 'search', 'get_post', 'get_citation', 'get_site_info',
    'get_random_post', 'get_embed', 'sudo', 'book_meeting', 'send_feedback']);
  assert.deepEqual([...browser.keys()], names);
  for (const tool of list.result.tools) {
    const web = browser.get(tool.name);
    assert.deepEqual(web.inputSchema, tool.inputSchema);
    assert.equal(web.description, tool.description);
    assert.equal(web.annotations.readOnlyHint, tool.annotations.readOnlyHint);
    assert.equal(web.annotations.consequentialHint, tool.name === 'send_feedback');
  }
  for (const action of (await json('actions.json')).actions) {
    if (action.tool) assert(names.includes(action.tool), action.command);
  }
  assert.deepEqual(list.result.tools.filter(t => !t.annotations.readOnlyHint).map(t => t.name), ['send_feedback']);
  t.mock.method(globalThis, 'fetch', request);
  async function call(name, args = {}) {
    const response = await rpc({ id: 6, method: 'tools/call', params: { name, arguments: args } });
    return response.json();
  }
  assert.equal((await call('list_site_actions')).error.code, -32602);
  const joke = { message: 'Nice try. This incident will be reported.' };
  assert.deepEqual((await call('sudo')).result.structuredContent, joke);
  assert.deepEqual(await browser.get('sudo').execute(), joke);
  await assert.rejects(browser.get('sudo').execute({ command: 'anything' }), /Unknown parameter/);
  assert.equal(globalThis.fetch.mock.callCount(), 0);
  const links = (await call('book_meeting')).result.structuredContent;
  assert.deepEqual(links.options.map(option => option.slug), ['15min', '30min']);
  assert.equal(links.available_starts, undefined);
  assert((await call('book_meeting', { days: 3 })).result.isError);
  assert((await call('book_meeting', { event: '15min', days: 8 })).result.isError);
  assert.deepEqual((await call('get_site_info')).result.structuredContent,
    { email: CONTACT_EMAIL, url: site + '/', agents_url: site + '/agents/' });
  const guide = { collection: 'pages', slug: 'agents' };
  for (const [name, field, file] of [['get_post', 'markdown', 'raw/pages/agents.md'], ['get_citation', 'bibtex', 'agents/citation.bib']]) {
    const remote = (await call(name, guide)).result.structuredContent;
    assert.deepEqual(await browser.get(name).execute(guide), remote);
    assert.equal(remote[field], await read(file));
  }
  const random = (await call('get_random_post')).result.structuredContent;
  assert.notEqual(random.collection, 'pages');
  assert.equal(random.markdown, await assets(random.raw_url).then(r => r.text()));
  const randomWeb = await browser.get('get_random_post').execute();
  assert.notEqual(randomWeb.collection, 'pages');
  assert.equal(randomWeb.markdown, await assets(randomWeb.raw_url).then(r => r.text()));
  for (const [input, path] of [
    ['/', '/'], ['https://kaushikreddy.xyz/', '/'],
    ['https://www.kaushikreddy.xyz/notes/nested/fixture?q=1#a-subsection', '/notes/nested/fixture/#a-subsection'],
    [site + '/blog/?q=1', '/blog/'], ['/now/', '/now/'], ['/tags/tide-pools/', '/tags/tide-pools/'],
  ]) {
    const card = (await call('get_embed', { url: input })).result.structuredContent;
    assert.equal(card.url, site + path);
    assert(card.html.includes('src="' + site + '/embed' + path + '"'));
    assert.deepEqual(await browser.get('get_embed').execute({ url: input }), card);
  }
  assert((await call('get_embed', { url: '/missing/' })).result.isError);
  const count = globalThis.fetch.mock.callCount();
  for (const url of ['https://other.example/notes/', '//other.example/', 'https://kaushikreddy.xyz.example/',
    'https://kaushikreddy.xyz:8080/', 'https://user@kaushikreddy.xyz/', 'http://kaushikreddy.xyz/',
    'javascript:alert(1)', 'notes/']) {
    const error = (await call('get_embed', { url })).result;
    assert.equal(error.isError, true);
    assert.match(error.content[0].text, /\/notes\//);
  }
  assert.equal(globalThis.fetch.mock.callCount(), count);
  const post = { collection: 'notes', slug: 'nested/fixture' };
  const badRegex = (await call('search', { query: '[', regex: true })).result;
  assert.equal(badRegex.isError, true);
  assert.match(badRegex.content[0].text, /Invalid RE2/);
  await assert.rejects(browser.get('search').execute({ query: '[', regex: true }), /Invalid RE2/);
  for (const [name, args] of [['list_posts', { sort: 'oldest', limit: 2 }], ['search', { query: 'Bathymetry' }],
    ['get_site_info', {}], ['get_embed', { url: '/notes/nested/fixture/#a-subsection' }],
    ['search', { query: 'Coast[a-z]+', regex: true, whole_word: true, case_sensitive: true }],
    ['search', { query: 'ocean', mode: 'semantic' }],
    ['search', { query: 'Coastal', case_sensitive: true, whole_word: true }],
    ['search', { query: 'Quillstone' }], ['search', { query: 'amberlight calibration', mode: 'exact' }],
    ['get_post', post], ['get_citation', post]]) {
    const expected = await browser.get(name).execute(args);
    if (name === 'get_post') assert.match(expected.markdown, /Café — A/);
    if (name === 'get_citation') assert.match(expected.bibtex, /Café — A/);
    const call = { method: 'tools/call', id: 2, params: { name, arguments: args } };
    const { result } = await (await rpc(call)).json();
    assert.deepEqual(result.structuredContent, expected);
    const legacy = await (await rpc(call, '2025-03-26')).json();
    assert.deepEqual(JSON.parse(legacy.result.content[0].text), expected);
    assert(!legacy.result.structuredContent);
  }
  const invalid = await rpc({ method: 'tools/call', id: 4, params: { name: 'search', arguments: { query: '' } } });
  assert.equal((await invalid.json()).result.isError, true);
  const missing = { name: 'get_post', arguments: { ...post, slug: 'nested/secret-canary' } };
  assert.equal((await (await rpc({ id: 3, method: 'tools/call', params: missing })).json()).result.isError, true);
  assert.equal((await rpc({ method: 'notifications/initialized' })).status, 202);
  const before = globalThis.fetch.mock.callCount();
  assert.equal((await rpc({ method: 'tools/call', params: { name: 'list_posts' } })).status, 202);
  assert.equal(globalThis.fetch.mock.callCount(), before);
  const visit = accept => worker.fetch(new Request(server.url, { headers: { accept } }), testEnv);
  const stream = await visit('text/event-stream');
  assert.equal(stream.status, 405);
  assert((await stream.text()).includes(site + '/agents/#mcp'));
  const page = await visit('text/html');
  assert.equal(page.status, 200);
  const welcome = await page.text();
  assert.deepEqual([...welcome.matchAll(/<a href="([^"]+)"/g)].map(m => m[1]), [site + '/agents/#mcp']);
  assert(welcome.includes('<title>MCP Endpoint - Kaushik Reddy</title>'));
  assert(welcome.includes('You found my MCP endpoint :)'));
  assert(welcome.includes('name="color-scheme" content="light dark"'));
  assert((await read('agents/index.html')).includes('id="mcp"'));
});

test('WebMCP reports missing routes without fetching a second set of assets', async t => {
  const tools = new Map();
  await register({ registerTool: tool => tools.set(tool.name, tool) }, site);
  const requests = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }));
  await assert.rejects(tools.get('list_posts').execute(), /404/);
  await assert.rejects(tools.get('search').execute({ query: 'test' }), /404/);
  await assert.rejects(tools.get('get_embed').execute({ url: '/' }), /No embed/);
  assert.deepEqual(requests.mock.calls.map(c => c.arguments[0].pathname),
    ['/api/posts.json', '/api/search.json', '/oembed']);
});

test('WebMCP uses the configured Worker and identifies whose opinions are shared on Google Forms', async t => {
  const endpoint = 'https://mcp.example.org/';
  const browser = new Map();
  const submissions = [];
  // No external requests. Exercise the real Worker with a fake form and calendar.
  const mock = t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === endpoint) {
      assert.equal(init.credentials, 'omit');
      assert.equal(init.redirect, 'error');
      const req = new Request(endpoint, init);
      req.headers.set('Origin', site);
      return worker.fetch(req, testEnv);
    }
    if (String(url).startsWith('https://api.cal.com/v2/slots?')) {
      return Response.json({ status: 'success', data: {} });
    }
    assert.equal(new URL(url).hostname, 'docs.google.com');
    assert.equal(init.method, 'POST');
    submissions.push(Object.fromEntries(new URLSearchParams(init.body)));
    return new Response('OK');
  });
  await register({ registerTool: tool => browser.set(tool.name, tool) }, site, endpoint);
  const send = browser.get('send_feedback').execute;
  await assert.rejects(send({ message: ' ' }), /nonempty/);
  await assert.rejects(send({ message: 'cancelled' }, { signal: AbortSignal.abort() }), /abort/i);
  assert.equal(mock.mock.callCount(), 0);
  const book = browser.get('book_meeting').execute;
  assert.deepEqual((await book()).options.map(o => o.slug), ['15min', '30min']);
  assert.deepEqual((await book({ event: '15min' })).available_starts, []);
  assert.equal((await send({ message: 'Mock only' })).submitted, true);
  await send({ sender: 'AI', message: 'AI observation' });
  await send({ sender: 'Human', message: 'Human note', contact: 'test@example.org' });
  await assert.rejects(send({ sender: 'No', message: 'Invalid' }), /sender/);
  assert.deepEqual(submissions, [
    { 'entry.1438150438': 'AI', 'entry.274389824': 'Mock only' },
    { 'entry.1438150438': 'AI', 'entry.274389824': 'AI observation' },
    { 'entry.1438150438': 'Human', 'entry.274389824': 'Human note', 'entry.1158843188': 'test@example.org' },
  ]);
  mock.mock.resetCalls();
  mock.mock.mockImplementation(async (_, init) => Response.json({
    id: JSON.parse(init.body).id, result: { content: [{ type: 'text', text: '{"delivered":true}' }] },
  }));
  assert.equal((await send({ message: 'Legacy mock' })).delivered, true);
  assert.equal(mock.mock.callCount(), 1);
  mock.mock.resetCalls();
  mock.mock.mockImplementation(async () => new Response('', { status: 503 }));
  await assert.rejects(send({ message: 'Mock failure' }), /503/);
  assert.equal(mock.mock.callCount(), 1);
  mock.mock.resetCalls();
  mock.mock.mockImplementation(async () => new Response('', { status: 429, headers: { 'Retry-After': '60' } }));
  await assert.rejects(send({ message: 'Throttled mock' }), /429.*60 seconds/);
  assert.equal(mock.mock.callCount(), 1);
});

test('portable Markdown preserves code, math and footnotes', () => {
  assert.equal(portableMarkdown('[link](a\\)b "title")', site), '[link](<' + site + '/a)b> "title")');
  const untouched = ['`[inline](../x)`', '```md', '[fenced](../x)', '```', '$x_i^2$', 'note[^1]', '', '[^1]: Footnote.'].join('\n');
  const md = portableMarkdown(untouched + '\n\n[read](../x) ![alt](/image.png) <img src="pic.png">', site + '/notes/one/');
  assert(md.startsWith(untouched));
  for (const path of ['/notes/x', '/image.png', '/notes/one/pic.png']) assert(md.includes(site + path));
});

test('a second build drops the final post in a collection and its last tags', async () => {
  await rm(join(root, 'src/content/blog/voyage.md'));
  build();
  assert(!(await json('catalog.json')).posts.some(post => post.collection === 'blog'));
  for (const path of ['search/index.json', 'agents/index.html', 'llms.txt', 'llms-full.txt', 'rss.xml', 'sitemap.xml']) {
    assert.doesNotMatch(await read(path), /tide-pools|voyage|bathymetry/i, path);
  }
  for (const path of ['blog/voyage/index.html', 'raw/blog/voyage.md', 'tags/tide-pools/index.html']) {
    await assert.rejects(read(path), { code: 'ENOENT' });
  }
  assert.deepEqual((await get('/api/search.json?q=Bathymetry')).results, []);
});

test('permanent guide and discovery still work after replacing all writing', async () => {
  for (const collection of ['notes', 'research']) {
    const path = join(root, 'src/content', collection);
    await rm(path, { recursive: true });
    await mkdir(path);
  }
  build();
  const { posts } = await get('/api/posts.json');
  assert.deepEqual(posts.map(doc => doc.slug).sort(), ['agents', 'home', 'now']);
  assert(!(await read('rss.xml')).includes('<item>'));
  const guide = await read('llms.txt');
  assert(!guide.includes('tag='));
  const examples = apiLinks(guide);
  assert(examples.length > 0);
  for (const url of examples) {
    const data = await get(url);
    assert((data.posts ?? data.results).some(doc => doc.collection === 'pages'), url);
  }
  const md = await read('raw/pages/agents.md');
  assert(!md.includes('nestedprobe'));
  assert(!md.includes('byline-fixture'));
  assert((await get('/api/search.json?q=WebMCP&mode=exact')).results.some(hit =>
    hit.url === site + '/agents/#mcp'));
  const home = await read('index.html');
  assert.match(home, /<span data-nosnippet[^>]*><a href="\/agents\/">AI Agent Guide<\/a><\/span>/);
  for (const match of md.matchAll(/\]\(<(https?:\/\/[^>]+)>\)/g)) {
    const link = new URL(match[1]);
    if (link.origin !== site) continue;
    if (link.pathname === '/feedback') {
      assert((await read('_redirects')).split('\n').some(line =>
        line.split(/\s+/).join(' ') === '/feedback ' + FEEDBACK_FORM_URL + ' 302'));
    } else if (link.pathname.startsWith('/api/')) {
      const result = await get(link.href);
      assert((result.results || result.posts).length, link.href);
    } else {
      const asset = link.pathname.endsWith('/') ? link.pathname + 'index.html' : link.pathname;
      assert((await read(asset)).length, link.href);
    }
  }
});
