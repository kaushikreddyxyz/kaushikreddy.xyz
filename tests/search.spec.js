import { chromium, expect, test, webkit } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// 100 headings on one page and one more on a newer page exercise the
// pagination boundary independently of edits to the site's real posts.
const blog = {
  t: 'Atlas', o: 'Finding a needle in a haystack.', g: ['math'],
  d: '2024-01-01', w: 600, l: 6, v: 'AA==',
};
const note = {
  t: 'Field notes', u: '/notes/field/', h: null, o: 'Needle and beacon.',
  g: ['tools', 'tooling'], d: '2025-05-04', w: 3, l: 3, v: 'AA==',
};
const entries = [
  ...Array.from({ length: 100 }, (_, i) => ({
    ...blog, h: 'Part ' + i, u: '/blog/atlas/#part-' + i,
  })),
  note,
];

test.beforeEach(async ({ page }) => {
  await page.route('**/search/index.json', (route) =>
    route.fulfill({ json: { dims: 1, entries } }));
  await page.context().route('**/search/{vocab.json,m2v.bin}', route => route.fulfill({ status: 404 }));
});

test('palette opens RSS and the appropriate Markdown link in a new tab', async ({ page }) => {
  // RSS and the index are generated at build time. Use plain text so neither
  // browser starts a download when checking the new tab's destination.
  await page.context().route(/\/(rss\.xml|llms\.txt|raw\/.*\.md)$/, route =>
    route.fulfill({ contentType: 'text/plain', body: 'test' }));
  for (const [path, command, label, destination] of [
    ['/', '/rss', 'RSS feed', '/rss.xml'],
    ['/', '/md', 'page as Markdown', '/raw/pages/home.md'],
    ['/blog/localizing-factual-recall/', '/md', 'page as Markdown', '/raw/blog/localizing-factual-recall.md'],
    ['/blog/', '/md', 'Markdown index', '/llms.txt'],
  ]) {
    await page.goto(path);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('combobox').fill(command);
    await expect(dialog.getByRole('option')).toContainText(label);
    const opened = page.context().waitForEvent('page');
    await dialog.getByRole('combobox').press('Enter');
    const tab = await opened;
    await expect(tab).toHaveURL(new URL(destination, page.url()).href);
    await tab.close();
  }
});

test('latest waits for the index and keeps catalog order on tied dates', async ({ page }) => {
  const { promise, resolve } = Promise.withResolvers();
  await page.route('**/search/index.json', async route => {
    await promise;
    await route.fulfill({ json: { dims: 1, entries: [
      { ...note, u: '/agents/' }, { ...note, u: '/blog/first/#section' }, note,
    ] } });
  });
  await page.route('**/blog/first/', route => route.fulfill({ body: 'First' }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const input = page.getByRole('dialog').getByRole('combobox');
  await input.fill('/latest');
  await input.press('Enter');
  resolve();
  await expect(page).toHaveURL(/\/blog\/first\/$/);
});

test('random explains an empty catalog instead of opening a standalone page', async ({ page }) => {
  await page.route('**/search/index.json', route =>
    route.fulfill({ json: { dims: 1, entries: [{ ...note, u: '/agents/' }] } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const input = page.getByRole('dialog').getByRole('combobox');
  await input.fill('/random');
  await input.press('Enter');
  await expect(page.locator('.toast')).toHaveText('No published posts yet.');
});

test('articles load the search index when the palette opens', async ({ page }) => {
  const requests = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path === '/search/index.json') requests.push(path);
  });
  await page.clock.install();
  await page.goto('/blog/localizing-factual-recall/');
  await page.clock.runFor(6500);
  expect(requests).toEqual([]);
  const index = page.waitForResponse(response => response.url().endsWith('/search/index.json'));
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await index;
  expect(requests).toEqual(['/search/index.json']);
});

test('the search model is warmed once and reused across page loads', async ({ browserName, baseURL }, testInfo) => {
  // Ephemeral WebKit contexts clear Cache Storage on navigation.
  const profile = await mkdtemp(join(tmpdir(), 'search-model-test-'));
  const browserType = browserName === 'webkit' ? webkit : chromium;
  const context = await browserType.launchPersistentContext(profile, { baseURL, channel: testInfo.project.use.channel });
  try {
    const page = context.pages()[0];
    const requests = [];
    for (const filename of ['vocab.json', 'm2v.bin']) {
      await context.route('**/search/' + filename, route => {
        requests.push(filename);
        return route.fulfill({ body: 'model fixture' });
      });
    }
    await page.goto('/');
    const modelCached = () => page.evaluate(async () => {
      const cache = await caches.open('site-search-model-v1');
      return !!(await cache.match('/search/vocab.json')) && !!(await cache.match('/search/m2v.bin'));
    });
    await expect.poll(modelCached).toBe(true);
    expect(requests.sort()).toEqual(['m2v.bin', 'vocab.json']);
    const worker = page.waitForEvent('worker');
    await page.goto('/notes/');
    const warmed = await worker;
    await warmed.evaluate(() => new Promise(resolve => setTimeout(resolve, 50)));
    await expect.poll(modelCached).toBe(true);
    expect(requests).toHaveLength(2);
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }
});

test('Pattern search reads URL settings and keeps the address stable as controls change', async ({ page }) => {
  const initial = '/search/?mode=pattern&q=needle&page=2';
  await page.goto(initial);
  const rows = page.locator('#sp-results > li');
  const count = page.locator('#sp-count-value');
  await expect(count).toHaveText('101 / 101 results');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(note.t);
  await page.getByRole('button', { name: 'First result page' }).click();
  await expect(rows).toHaveCount(100);
  await expect(count).toHaveText('1–100 / 101 results');
  await expect(page).toHaveURL(initial);

  await page.getByRole('button', { name: 'Grouped', exact: true }).click();
  await expect(count).toHaveText('2 pages', { useInnerText: true });
  await expect(rows.first()).toContainText('100 matches');
  await page.getByRole('button', { name: 'Date', exact: true }).click();
  await expect(rows.first()).toContainText(note.t);
  await expect(page).toHaveURL(initial);

  const sorted = '/search/?mode=pattern&q=needle&view=grouped&sort=newest&word=1';
  await page.goto(sorted);
  await expect(count).toHaveText('2 pages', { useInnerText: true });
  await expect(rows.first()).toContainText(note.t);
  await expect(page.getByRole('button', { name: 'Whole words' })).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('button', { name: 'Match case' }).click();
  await expect(count).toHaveText('1 page', { useInnerText: true });
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(blog.t);
  await expect(page).toHaveURL(sorted);
  await page.reload();
  await expect(count).toHaveText('2 pages', { useInnerText: true });
  await expect(rows.first()).toContainText(note.t);
});

test('Regex keeps palette and URL matches, case, highlights and grouped counts in sync', async ({ page }) => {
  // Matching and highlighting must both avoid compiling the pattern on the UI thread.
  await page.addInitScript(() => {
    window.RegExp = new Proxy(RegExp, {
      construct(target, args) {
        if (String(args[0]).includes('N[e]edle')) window.compiledOnMain = true;
        return Reflect.construct(target, args);
      },
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const palette = page.getByRole('dialog');
  await palette.getByRole('button', { name: 'Pattern', exact: true }).click();
  await palette.getByRole('button', { name: 'Regex' }).click();
  await palette.getByRole('button', { name: 'Match case' }).click();
  await palette.getByRole('combobox').fill('N[e]edle');
  await expect(palette.getByRole('option')).toHaveCount(1);
  await expect(palette.getByRole('option')).toContainText(note.t);
  await expect(palette.locator('mark')).toHaveText('Needle');
  expect(await page.evaluate(() => window.compiledOnMain)).toBeFalsy();
  await palette.getByRole('link', { name: 'Full search' }).click();
  await expect(page).toHaveURL(/[?&]regex=1(?:&|$)/);
  const rows = page.locator('#sp-results > li');
  await expect(rows).toHaveCount(1);
  await expect(rows.locator('mark')).toHaveText('Needle');
  await page.getByRole('button', { name: 'Grouped', exact: true }).click();
  await page.getByRole('button', { name: 'Match case' }).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('100 matches');
  await expect(rows.first().locator('mark')).toHaveText('needle');
  // A pending worker has no results yet and must not reset the requested page.
  await page.goto('/search/?mode=pattern&regex=1&q=N%5Be%5Dedle&page=2');
  await expect(page.locator('#sp-count-value')).toHaveText('101 / 101 results');
  await expect(rows).toHaveCount(1);
  await expect(rows.locator('mark')).toHaveText('Needle');
  expect(await page.evaluate(() => window.compiledOnMain)).toBeFalsy();
});

for (const surface of ['page', 'palette']) {
  test(`Regex timeout, invalid input and recovery on the ${surface}`, async ({ page }) => {
    // Stall the first regex worker without evaluating an expensive pattern.
    // The next query uses a real worker, including on WebKit.
    await page.addInitScript(() => {
      window.Worker = class extends Worker {
        constructor(url, options) {
          super(url, options);
          this.stall = options?.name === 'search-regex' && !window.regexState;
        }
        postMessage(...args) {
          if (!this.stall) return super.postMessage(...args);
          window.regexState = 'pending';
        }
        terminate() {
          if (this.stall) window.regexState = 'terminated';
          super.terminate();
        }
      };
    });
    await page.goto('/search/?mode=pattern&regex=1' + (surface === 'page' ? '&q=needle' : ''));
    const palette = page.getByRole('dialog');
    const input = surface === 'page' ? page.locator('#sp-input') : palette.getByRole('combobox');
    const message = surface === 'page' ? page.locator('#sp-message') : palette.locator('.search-message');
    const rows = surface === 'page' ? page.locator('#sp-results > li') : palette.getByRole('option');
    if (surface === 'palette') {
      await page.getByRole('button', { name: 'Search', exact: true }).click();
      await input.fill('needle');
    }
    await page.waitForFunction(() => window.regexState === 'pending', undefined, { timeout: 3000 });
    await expect(input).toBeEditable();
    await expect(message).toContainText('timed out');
    expect(await page.evaluate(() => window.regexState)).toBe('terminated');
    await expect(rows).toHaveCount(0);
    await input.fill('[');
    await expect(message).toContainText('Invalid regular expression');
    await input.fill('bea[c]on');
    await expect(rows).toHaveCount(1);
    await expect(rows.locator('mark')).toHaveText('beacon');
    await expect(message).toBeHidden();
  });
}

test('menu sorting reads the initial order from the URL and keeps the address stable', async ({ page }) => {
  const initial = '/tags/demo/?sort=title';
  await page.goto(initial);
  const titles = page.locator('[data-sort-list] h2');
  await expect(titles.first()).toHaveText('Formatting & Layout Stress Test');
  await page.getByRole('button', { name: 'Title', exact: true }).click();
  await expect(titles.first()).toHaveText('Lorem Ipsum');
  await expect(page).toHaveURL(initial);
});

test('each sortable listing displays the word count it sorts by', async ({ page }) => {
  for (const path of ['/blog/', '/notes/', '/research/', '/tags/demo/']) {
    await page.goto(path + '?sort=shortest');
    const rows = page.locator('[data-sort-length]');
    await expect(rows.first()).toBeVisible();
    const counts = await rows.evaluateAll(items => items.map(item => Number(item.dataset.sortLength)));
    await expect(rows.locator('.blog-entry-meta')).toHaveText(counts.toSorted((a, b) => a - b)
      .map(count => new RegExp(`\\s${count.toLocaleString('en-US')} words?\\s*$`)));
  }
});

test('length sorting shows passage counts in Flat and page counts in Grouped', async ({ page }) => {
  // The longest page has the shortest passage. The indexed text may also be truncated.
  await page.route('**/search/index.json', route => route.fulfill({ json: {
    dims: 1, entries: [{ ...entries[0], w: 1200 }, { ...note, w: 40, l: 30 }],
  } }));
  await page.goto('/search/?mode=pattern&q=needle&view=flat&sort=shortest');
  const lengths = page.locator('#sp-results .search-result-length');
  await expect(lengths).toHaveText(['6-word passage', '30-word passage']);
  await page.getByRole('button', { name: 'Grouped', exact: true }).click();
  await expect(lengths).toHaveText(['40 words', '1,200 words']);
});

test('empty Semantic browses eligible pages and empty Pattern waits for text', async ({ page }) => {
  const initial = '/search/?mode=semantic';
  await page.goto(initial);
  const rows = page.locator('#sp-results > li');
  await expect(rows).toHaveCount(2);
  await page.getByRole('button', { name: 'Pattern', exact: true }).click();
  await expect(rows).toHaveCount(0);
  await expect(page.locator('#sp-results-bar')).toBeHidden();
  await expect(page).toHaveURL(initial);
  await page.goto('/search/?mode=semantic&in=notes');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(note.t);
});

test('search previews fade only when more lines exist than fit', async ({ page }) => {
  const longText = 'A longer passage with several words. '.repeat(14).trim();
  await page.route('**/search/index.json', route => route.fulfill({ json: {
    dims: 1, entries: [{ ...entries[0], o: longText }, note],
  } }));
  await page.setViewportSize({ width: 700, height: 800 });
  await page.goto('/search/?mode=semantic');
  const long = page.locator('.sp-preview').filter({ hasText: longText });
  const short = page.locator('.sp-preview').filter({ hasText: note.o });
  await expect(long).toHaveCSS('mask-image', /linear-gradient/);
  await expect(short).toHaveCSS('mask-image', 'none');
  await expect(short).toHaveText(note.o);
});

async function searchControlPositions(page) {
  const controls = page.locator([
    '#sp-facet-list .count-heading', '#sp-facet-list button[data-kind]',
    '.sp-filter-shortcuts button', '#sp-results-bar #sp-status', '#sp-results-bar button',
  ].join(', '));
  return controls.evaluateAll(elements => elements.filter(el => el.getClientRects().length).map(el => {
    const { x, y } = el.getBoundingClientRect();
    return [el.id || el.getAttribute('aria-label') || el.textContent.trim(), Math.round(x), Math.round(y)];
  }));
}

test('semantic reranking updates the counts without moving the search controls', async ({ page }) => {
  let releaseScores;
  const gate = new Promise((resolve) => { releaseScores = resolve; });
  await page.route('**/api/rerank', async (route) => {
    await gate;
    const { docs } = route.request().postDataJSON();
    await route.fulfill({ json: { scores: docs.map(() => 0.001) } });
  });

  await page.goto('/search/?mode=semantic');
  const rows = page.locator('#sp-results > li');
  const count = page.locator('#sp-count-value');
  const toolsFacet = page.locator('#sp-facet-tag-tools');
  await expect(rows).toHaveCount(2);
  await page.evaluate(() => document.fonts.ready);
  const initial = await searchControlPositions(page);
  try {
    await page.getByRole('textbox', { name: 'Search', exact: true }).fill('beacon');
    await expect(rows).toHaveCount(1);
    await expect(toolsFacet).toContainText('1 page');
    await expect(page.locator('#sp-facet-tag-math')).toContainText('0 pages');
    expect(await searchControlPositions(page)).toEqual(initial);
    await toolsFacet.focus();
  } finally {
    releaseScores();
  }
  const message = page.locator('#sp-message');
  await expect(message).toHaveText('No results.');
  await expect(rows).toHaveCount(0);
  await expect(count).toHaveText('0 pages', { useInnerText: true });
  await expect(toolsFacet).toContainText('0 pages');
  await expect(toolsFacet).toBeEnabled();
  await expect(toolsFacet).toBeFocused();
  expect(await searchControlPositions(page)).toEqual(initial);
  const toolbar = await page.locator('#sp-results-bar').boundingBox();
  expect((await message.boundingBox()).y).toBeGreaterThanOrEqual(toolbar.y + toolbar.height);
  await page.getByRole('button', { name: 'Flat', exact: true }).click();
  await expect(count).toHaveText('0 results');
  expect(await searchControlPositions(page)).toEqual(initial);
});

test('semantic grouping links to the best passage and flat results keep their relevance order', async ({ page }) => {
  await page.route('**/search/index.json', (route) => route.fulfill({
    json: { dims: 1, entries: [entries[0], entries[1], note] },
  }));
  await page.route('**/api/rerank', (route) => {
    const { docs } = route.request().postDataJSON();
    const scores = docs.map(doc => doc.startsWith(note.t) ? 0.81 : doc.includes('Part 1') ? 0.49 : 0.04);
    return route.fulfill({ json: { scores } });
  });

  await page.goto('/search/?mode=semantic&q=needle');
  const links = page.locator('#sp-results .sp-item-link');
  await expect(links).toHaveCount(2);
  await expect(links.nth(0)).toHaveAttribute('href', note.u);
  await expect(links.nth(1)).toHaveAttribute('href', entries[1].u);
  await expect(page.locator('#sp-results .kbar-conf')).toHaveCount(2);

  await page.getByRole('button', { name: 'Flat', exact: true }).click();
  await expect(links).toHaveCount(3);
  await expect(links.nth(0)).toHaveAttribute('href', note.u);
  await expect(links.nth(1)).toHaveAttribute('href', entries[1].u);
  await expect(links.nth(2)).toHaveAttribute('href', entries[0].u);
});

test('semantic reranking includes keyword hits and keeps the local tail in order', async ({ page }) => {
  const candidates = Array.from({ length: 34 }, (_, i) => ({
    ...note, t: 'Passage ' + i, u: '/notes/passage-' + i + '/',
    o: i === 33 ? 'A beacon.' : 'A related passage.',
    v: Buffer.from([127 - i * 2, 0]).toString('base64'),
  }));
  await page.route('**/search/index.json', route => route.fulfill({
    json: { dims: 2, calib: { lo: 0, hi: 1 }, entries: candidates },
  }));
  await page.context().route('**/search/vocab.json', route => route.fulfill({
    json: { meta: { rows: 2, dims: 2 }, vocab: { beacon: 1 }, unkId: 0 },
  }));
  const weights = Buffer.from([0, 0, 127, 0, 0, 0, 128, 63, 0, 0, 128, 63]);
  await page.context().route('**/search/m2v.bin', route => route.fulfill({ body: weights }));
  const batches = [];
  await page.route('**/api/rerank', async route => {
    const { docs } = route.request().postDataJSON();
    batches.push(docs);
    await route.fulfill({ json: { scores: docs.map((_, i) => 0.6 + i / 100) } });
  });

  await page.goto('/search/?mode=semantic&q=beacon&view=flat');
  const links = page.locator('#sp-results .sp-item-link');
  await expect(links).toHaveCount(34);
  await expect(links.first()).toHaveAttribute('href', candidates[28].u);
  await expect(links.nth(29)).toHaveAttribute('href', candidates[0].u);
  expect((await links.evaluateAll(elements => elements.map(link => link.getAttribute('href')))).slice(30))
    .toEqual(candidates.slice(29, 33).map(hit => hit.u));
  expect(batches.map(docs => docs.map(doc => doc.split('\n')[0])))
    .toEqual([[candidates[0], candidates[33], ...candidates.slice(1, 29)].map(hit => hit.t)]);
  const percentages = await page.locator('#sp-results .ring-num').allTextContents();
  expect(percentages.reduce((sum, value) => sum + Number.parseInt(value, 10), 0)).toBe(100);
});

test('Semantic resolves a title typo while Pattern stays literal', async ({ page }) => {
  const formatting = { ...blog, t: 'Formatting & Layout Stress Test', u: '/blog/stress-test/#some-text' };
  await page.route('**/search/index.json', route => route.fulfill({ json: { dims: 1, entries: [formatting, note] } }));
  const batches = [];
  await page.route('**/api/rerank', route => {
    const { q, docs } = route.request().postDataJSON();
    batches.push({ q, docs });
    return route.fulfill({ json: { scores: docs.map(() => 0.0144) } });
  });
  await page.goto('/search/?mode=semantic&q=frmatting');
  await expect(page.locator('#sp-results .sp-item-link')).toHaveAttribute('href', formatting.u);
  const notice = page.locator('#sp-message');
  await expect(notice).toHaveText('No strong matches. Here are some possibly related results.');
  const toolbar = await page.locator('#sp-results-bar').boundingBox();
  const box = await notice.boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(toolbar.y + toolbar.height);
  expect((await page.locator('#sp-results').boundingBox()).y).toBeGreaterThanOrEqual(box.y + box.height);
  expect(batches).toHaveLength(1);
  expect(batches[0].q).toBe('formatting');
  await expect(page.locator('#sp-results .kbar-conf')).toHaveCount(0);
  await page.getByRole('button', { name: 'Pattern', exact: true }).click();
  await expect(page.locator('#sp-results .sp-item-link')).toHaveCount(0);
});

test('Semantic includes matching text from late in a passage in the reranker excerpt', async ({ page }) => {
  const long = { ...blog, u: '/blog/atlas/#code', o: 'Prologue '.repeat(178), p: ' Look for cosine_schedule here.' };
  await page.route('**/search/index.json', route => route.fulfill({ json: { dims: 1, entries: [long, note] } }));
  const sent = page.waitForRequest(request => request.url().endsWith('/api/rerank'));
  await page.route('**/api/rerank', route => route.fulfill({ json: { scores: [0.81] } }));
  await page.goto('/search/?mode=semantic&q=cosine_schedule');
  const { docs } = (await sent).postDataJSON();
  expect(docs).toHaveLength(1);
  expect(docs[0]).toContain('Look for cosine_schedule here.');
  expect(docs[0].length).toBeLessThanOrEqual(1600);
  await expect(page.locator('#sp-results .sp-item-link')).toHaveAttribute('href', long.u);
});

test('Tab takes the hovered palette filter and Full search carries it to the page', async ({ page }) => {
  await page.goto('/search/?mode=pattern');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const palette = page.getByRole('dialog');
  const query = palette.getByRole('combobox');
  await query.fill('@n');
  await palette.getByRole('option').filter({ hasText: '@now' }).hover();
  await query.press('Tab');
  await expect(palette.getByRole('button', { name: 'Remove @now' })).toBeVisible();
  await query.fill('needle');
  await palette.getByRole('button', { name: 'Whole words' }).click();
  await palette.getByRole('link', { name: 'Full search' }).click();
  await expect(page).toHaveURL(/[?&]in=now(?:&|$)/);
  await expect(page.getByRole('button', { name: 'Remove @now' })).toBeVisible();
  await expect(page.locator('#sp-input')).toHaveValue('needle');
  await expect(page.getByRole('button', { name: 'Whole words' })).toHaveAttribute('aria-pressed', 'true');
});

test.describe('phone layout', () => {
  test.use({ viewport: { width: 390, height: 812 }, hasTouch: true, isMobile: true });

  test('Pattern keeps the mobile controls in place through an empty search and recovery', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 730 });
    await page.goto('/search/?mode=pattern&q=needle&sort=newest');
    const field = page.locator('#sp-input');
    const rows = page.locator('#sp-results > li');
    const count = page.locator('#sp-count-value');
    const date = page.getByRole('button', { name: 'Date', exact: true });
    await expect(rows).toHaveCount(2);
    await expect(date).toHaveAttribute('aria-pressed', 'true');
    await page.evaluate(() => document.fonts.ready);
    const populated = await searchControlPositions(page);

    await field.fill('xyz');
    await expect(page.locator('#sp-message')).toHaveText('No results.');
    await expect(rows).toHaveCount(0);
    await expect(count).toBeVisible();
    await expect(count).toHaveText('0 pages', { useInnerText: true });
    await expect(page.getByRole('button', { name: 'Grouped', exact: true })).toBeHidden();
    expect(await searchControlPositions(page)).toEqual(populated);

    await page.setViewportSize({ width: 1200, height: 800 });
    await expect(page.locator('#sp-results-bar #sp-count-value')).toHaveText('0 results');
    await expect(page.locator('#sp-facet-tag-tools')).toContainText('0 pages');
    await page.setViewportSize({ width: 320, height: 730 });
    await expect(page.locator('#sp-results-footer #sp-count-value')).toHaveText('0 pages', { useInnerText: true });

    await field.fill('beacon');
    await expect(rows).toHaveCount(1);
    await expect(count).toHaveText('1 page', { useInnerText: true });
    await expect(date).toHaveAttribute('aria-pressed', 'true');
    expect(await searchControlPositions(page)).toEqual(populated);
  });

  test('the first results keep the layout top and put an overflowing count below the list', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 730 });
    let releaseIndex;
    const indexGate = new Promise(resolve => { releaseIndex = resolve; });
    await page.route('**/search/index.json', async route => {
      await indexGate;
      await route.fulfill({ json: { dims: 1, entries } });
    });

    await page.goto('/search/?mode=pattern&q=needle');
    await expect(page.locator('#sp-message')).toHaveText('Loading search…');
    await expect(page.getByRole('contentinfo')).not.toBeInViewport({ ratio: 0.01 });
    await page.evaluate(async () => { await document.fonts.ready; });
    const loadingTop = await page.locator('.sp-layout').evaluate(layout => layout.getBoundingClientRect().top);

    // Read the first populated state before ResizeObserver can move the count.
    await page.evaluate(() => {
      const layout = document.querySelector('.sp-layout');
      const results = document.getElementById('sp-results');
      window.firstSearchResults = new Promise(resolve => {
        const observer = new MutationObserver(() => {
          if (!results.firstElementChild) return;
          observer.disconnect();
          resolve({
            top: layout.getBoundingClientRect().top,
            countParent: document.getElementById('sp-status').parentElement.id,
          });
        });
        observer.observe(results, { childList: true });
      });
    });
    releaseIndex();

    const firstResults = await page.evaluate(() => window.firstSearchResults);
    expect(firstResults.top).toBeCloseTo(loadingTop);
    expect(firstResults.countParent).toBe('sp-results-footer');
  });

  test('typing a filter, tapping a suggestion, and inserting a soft-keyboard space apply chips', async ({ page }) => {
    const initial = '/search/?mode=pattern&q=needle&view=flat&page=2';
    await page.goto(initial);
    const input = page.locator('#sp-input');
    const count = page.locator('#sp-count-value');
    await expect(count).toHaveText('2 pages', { useInnerText: true });
    await expect(page.getByRole('button', { name: 'Flat', exact: true })).toBeHidden();

    await page.getByRole('button', { name: 'Filter by section' }).tap();
    await expect(input).toHaveValue('needle @');
    await page.keyboard.insertText('not');
    await page.keyboard.insertText(' ');
    await expect(page.getByRole('button', { name: 'Remove @notes' })).toBeVisible();
    await expect(count).toHaveText('1 page', { useInnerText: true });

    await page.getByRole('button', { name: 'Filter by tag' }).tap();
    await page.getByRole('option').filter({ hasText: '#tools' }).tap();
    await expect(page.getByRole('button', { name: 'Remove #tools' })).toBeVisible();
    await expect(page.getByRole('listbox', { name: 'Filter suggestions' })).toBeHidden();
    await expect(page.locator('#sp-results > li')).toContainText(note.t);
    await expect(page).toHaveURL(initial);
    await page.setViewportSize({ width: 1200, height: 800 });
    await expect(page.getByRole('button', { name: 'Flat', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#sp-facets [data-value="tools"]')).toBeVisible();
  });
});

test('selected sections and tags keep their label weight and share the chip text color', async ({ page }) => {
  await page.goto('/search/?mode=pattern&q=needle');
  for (const [kind, value, label] of [['scope', 'notes', '@notes'], ['tag', 'tools', '#tools']]) {
    const facet = page.locator(`#sp-facet-${kind}-${value}`);
    await expect(facet).toBeVisible();
    const text = facet.locator('span').first();
    const weight = await text.evaluate(el => getComputedStyle(el).fontWeight);
    await facet.click();
    await page.mouse.move(0, 0);
    await expect(facet).toHaveAttribute('aria-pressed', 'true');
    const chip = page.locator('#sp-chips .filter-chip > span').filter({ hasText: label });
    await expect(text).toHaveCSS('font-weight', weight);
    await expect(chip).toHaveCSS('font-weight', weight);
    await expect(text).toHaveCSS('color', await chip.evaluate(el => getComputedStyle(el).color));
  }
});

test('page completion skips applied sections and tags on desktop and phone', async ({ page }) => {
  await page.goto('/search/?mode=pattern&q=needle&in=notes&tags=tooling');
  const field = page.locator('#sp-input');
  await field.fill('needle @n');
  await expect(field).toHaveAttribute('aria-activedescendant', 'sp-facet-scope-now');
  await expect(page.locator('#sp-facet-scope-notes')).toHaveAttribute('aria-pressed', 'true');
  await field.press('Tab');
  await expect(page.getByRole('button', { name: 'Remove @notes' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove @now' })).toBeVisible();

  // The desktop list still supports deliberately toggling a filter off.
  await page.locator('#sp-facet-scope-notes').click();
  await expect(page.getByRole('button', { name: 'Remove @notes' })).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 812 });
  await field.fill('needle #tool');
  const options = page.getByRole('listbox', { name: 'Filter suggestions' }).getByRole('option');
  await expect(options).toHaveCount(1);
  await expect(options.first()).toContainText('#tools');
  await field.press('Tab');
  await expect(page.getByRole('button', { name: 'Remove #tools' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove #tooling' })).toBeVisible();
  await field.fill('needle #tool');
  await expect(page.getByRole('listbox', { name: 'Filter suggestions' })).toBeHidden();
});

test('palette completion offers the remaining filter for a repeated prefix', async ({ page }) => {
  await page.goto('/search/?mode=pattern');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const palette = page.getByRole('dialog');
  const field = palette.getByRole('combobox');
  for (const [prefix, selected, remaining] of [
    ['@n', '@notes', '@now'],
    ['#tool', '#tooling', '#tools'],
  ]) {
    await field.fill(selected);
    await expect(palette.getByRole('option', { selected: true })).toContainText(selected);
    await field.press('Tab');
    await field.fill(prefix);
    await expect(palette.getByRole('option', { selected: true })).toContainText(remaining);
    await field.press('Tab');
    await expect(palette.getByRole('button', { name: 'Remove ' + selected })).toBeVisible();
    await expect(palette.getByRole('button', { name: 'Remove ' + remaining })).toBeVisible();
  }
});

test('homepage quick links prefill a command and wait for confirmation', async ({ page }) => {
  await page.goto('/');
  const palette = page.getByRole('dialog');
  const field = palette.getByRole('combobox');
  for (const command of ['/calendar', '/feedback', '/now']) {
    await page.locator(`.home a[data-palette="${command}"]`).click();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(command);
    await expect(palette.getByRole('option', { selected: true })).toContainText(command);
    await expect(page).toHaveURL(new URL('/', page.url()).href);
    if (command === '/now') {
      await field.press('Enter');
      await expect(page).toHaveURL(/\/now\/?$/);
    } else {
      await field.press('Escape');
      await expect(field).toHaveValue('');
      await field.press('Escape');
      await expect(palette).toBeHidden();
    }
  }
});

test('Elsewhere marks external suggestions and opens a profile directly from @', async ({ page, context }) => {
  await context.route('https://github.com/**', route => route.fulfill({ body: 'GitHub' }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const palette = page.getByRole('dialog');
  await palette.getByRole('combobox').fill('@');
  const elsewhere = palette.getByText('Elsewhere', { exact: true });
  await expect(elsewhere).toBeVisible();
  const external = palette.locator('.kbar-label:text-is("Elsewhere") ~ [role=option]');
  await expect(external.filter({ hasText: '@gh' })).toHaveCount(1);
  await expect(palette.getByRole('option').filter({ hasText: '@cal' })).toHaveCount(0);
  await expect(external.locator('.kbar-ext svg')).toHaveCount(await external.count());
  await expect(palette.getByRole('option').filter({ hasText: '@blog' }).locator('.kbar-ext')).toHaveCount(0);

  const [profile] = await Promise.all([
    context.waitForEvent('page'),
    palette.getByRole('option').filter({ hasText: '@gh' }).locator('.kbar-ext svg').click(),
  ]);
  await expect(profile).toHaveURL('https://github.com/kaushikreddyxyz');
  expect(await profile.evaluate(() => window.opener === null)).toBe(true);
  await expect(palette).toBeHidden();
});

test('a partial Elsewhere prefix opens with Enter and still completes with Tab', async ({ page, context }) => {
  await context.route('https://github.com/**', route => route.fulfill({ body: 'GitHub' }));
  await page.goto('/');
  const trigger = page.getByRole('button', { name: 'Search', exact: true });
  await trigger.click();
  const palette = page.getByRole('dialog');
  const field = palette.getByRole('combobox');
  await field.fill('two words @g');
  await expect(palette.getByText('Elsewhere', { exact: true })).toBeVisible();
  await expect(palette.getByText('Sections', { exact: true })).toHaveCount(0);
  const [github] = await Promise.all([context.waitForEvent('page'), field.press('Enter')]);
  await expect(github).toHaveURL('https://github.com/search?q=user%3Akaushikreddyxyz%20two%20words');
  await github.close();
  await trigger.click();
  await field.fill('@g');
  await field.press('Tab');
  await expect(palette.getByRole('button', { name: 'Remove @gh' })).toBeVisible();
  await expect(palette.getByText('Elsewhere', { exact: true })).toBeVisible();
  await expect(palette.getByRole('option').filter({ hasText: 'Open my GitHub' })).toBeVisible();
});
