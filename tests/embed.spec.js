import { expect, test } from '@playwright/test';
import { createServer } from 'node:http';

const post = '/blog/stress-test/';
const postTitle = 'Formatting & Layout Stress Test';
const discovery = 'head link[rel="alternate"][type="application/json+oembed"]';

test.describe('embeds without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('published pages advertise absolute previews and a working discovery URL', async ({ page, request, baseURL }) => {
    for (const path of [post, '/notes/on-reading-slowly/', '/research/sae-feature-geometry/', '/', '/now/', '/agents/', '/blog/', '/tags/', '/tags/math/', '/search/']) {
      await page.goto(path, { waitUntil: 'domcontentloaded' });
      const title = await page.locator('main h1').innerText();
      const meta = (key, kind = 'property') => page.locator(`head meta[${kind}="${key}"]`).getAttribute('content');
      const canonical = new URL(await meta('og:url'));
      expect(canonical.pathname).toBe(path);
      expect(await page.title()).toBe((path === '/' ? 'Home' : title) + ' - Kaushik Reddy');
      expect(await meta('og:title')).toBe(title);
      const isPost = path === '/agents/' || /^\/(blog|notes|research)\/.+/.test(path);
      expect(await meta('og:type')).toBe(isPost ? 'article' : 'website');
      expect(await meta('og:description')).toBeTruthy();
      const image = new URL(await meta('og:image'));
      expect(image.origin).toBe(canonical.origin);
      expect(await meta('twitter:card', 'name')).toBe(isPost ? 'summary_large_image' : 'summary');
      expect(await meta('og:image:width')).toBe(isPost ? '1200' : '512');
      expect(await meta('og:image:height')).toBe(isPost ? '630' : '512');
      if (isPost) {
        const thumbnail = await request.get(new URL(image.pathname, baseURL).href);
        expect(thumbnail.status()).toBe(200);
        expect(thumbnail.headers()['content-type']).toContain('image/png');
        const png = await thumbnail.body();
        expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
      }
      expect(await meta('twitter:title', 'name')).toBe(title);
      expect(await meta('twitter:image', 'name')).toBe(await meta('og:image'));

      const endpoint = new URL(await page.locator(discovery).getAttribute('href'));
      expect(endpoint.origin).toBe(canonical.origin);
      expect(endpoint.pathname).toMatch(/^\/oembed\/?$/);
      expect(endpoint.searchParams.get('url')).toBe(canonical.href);
      // A local preview of a production build advertises its production origin.
      const result = await request.get(new URL(endpoint.pathname + endpoint.search, baseURL).href);
      expect(result.status(), path).toBe(200);
      expect((await result.json()).title).toBe(title);
    }
  });

  test('the oEmbed iframe renders on another origin and respects consumer dimensions', async ({ page, request, baseURL }) => {
    await page.goto(post);
    const canonical = new URL(await page.locator('meta[property="og:url"]').getAttribute('content'));
    const result = await request.get('/oembed', { params: {
      url: canonical.href + '?source=test#article:title',
      maxwidth: 320, maxheight: 180, format: 'json',
    } });
    expect(result.status()).toBe(200);
    expect(result.headers()['content-type']).toContain('application/json');
    expect(result.headers()['access-control-allow-origin']).toBe('*');
    const card = await result.json();
    expect(card).toMatchObject({ version: '1.0', type: 'rich', title: postTitle });
    expect(card.width).toBeGreaterThan(0);
    expect(card.width).toBeLessThanOrEqual(320);
    expect(card.height).toBeGreaterThan(0);
    expect(card.height).toBeLessThanOrEqual(180);

    if (canonical.origin !== new URL(baseURL).origin) {
      // Exercise this build's assets when it advertises the production hostname.
      await page.route(canonical.origin + '/**', async route => {
        const { pathname, search } = new URL(route.request().url());
        await route.fulfill({ response: await route.fetch({ url: new URL(pathname + search, baseURL).href }) });
      });
    }
    const reader = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(card.html);
    });
    await new Promise((resolve, reject) => reader.once('error', reject).listen(0, '127.0.0.1', resolve));
    try {
      await page.goto(`http://127.0.0.1:${reader.address().port}/`);
      const iframe = page.locator('iframe');
      expect(new URL(await iframe.getAttribute('src')).pathname).toBe('/embed' + post);
      await expect(iframe).toHaveAttribute('width', String(card.width));
      await expect(iframe).toHaveAttribute('height', String(card.height));
      const frame = page.frameLocator('iframe');
      const original = frame.getByRole('link', { name: postTitle });
      await expect(original).toBeVisible();
      expect(new URL(await original.getAttribute('href'), baseURL).pathname).toBe(post);
      await expect(frame.locator('body')).not.toContainText('<!doctype html>');
      await expect(frame.locator('head meta[name="robots"]')).toHaveAttribute('content', /noindex/);
      await expect(frame.locator('header.topbar, footer.site-footer, iframe')).toHaveCount(0);
      await expect(frame.locator(discovery)).toHaveCount(0);
    } finally {
      reader.close();
    }

    await page.goto('/embed/stress-test/');
    await expect(page.getByRole('link', { name: postTitle })).toBeVisible();
  });
});

test('a section embed links to the original heading and omits tracking parameters', async ({ page, request, baseURL }) => {
  await page.goto(post);
  const url = await page.locator('meta[property="og:url"]').getAttribute('content');
  const response = await request.get('/oembed', { params: { url: url + '?ref=reader#some-text' } });
  const card = await response.json();
  await page.setContent(card.html.replace(new URL(url).origin, new URL(baseURL).origin));
  const link = page.frameLocator('iframe').getByRole('link', { name: card.title });
  await expect(link).toHaveJSProperty('href', new URL(post + '#some-text', baseURL).href);
});

test('oEmbed rejects unsupported formats, unrelated sites and unpublished paths', async ({ page, request }) => {
  await page.goto(post);
  const url = await page.locator('head meta[property="og:url"]').getAttribute('content');
  for (const params of [
    {}, { url: 'unparseable' }, { url: 'https://other.example/blog/stress-test/' },
    { url: new URL('/blog/no-such-post/', url).href }, { url: new URL('/embed' + post, url).href },
  ]) {
    const res = await request.get('/oembed', { params });
    expect(res.status()).toBeGreaterThanOrEqual(400);
    expect(res.status()).toBeLessThan(500);
  }
  const xml = await request.get('/oembed', { params: { url, format: 'xml' } });
  expect(xml.status()).toBe(501);
});

test('the palette copies the same iframe supplied by the provider', async ({ page, request }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async text => { window.copiedEmbed = text; } },
    });
  });
  await page.goto(post);
  const url = await page.locator('meta[property="og:url"]').getAttribute('content');
  const response = await request.get('/oembed', { params: { url } });
  const { html } = await response.json();
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const palette = page.getByRole('dialog');
  await palette.getByRole('combobox').fill('/embed');
  await palette.getByRole('option').filter({ hasText: '/embed' }).click();
  await expect.poll(() => page.evaluate(() => window.copiedEmbed)).toBe(html);
});
