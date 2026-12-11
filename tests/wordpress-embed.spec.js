import { expect, test } from '@playwright/test';

test('WordPress discovery provides a fallback link and sandbox-compatible card', async ({ page, request, baseURL }) => {
  await page.goto('/blog/stress-test/');
  const url = await page.locator('meta[property="og:url"]').getAttribute('content');
  const response = await request.get('/oembed', {
    params: { url, shape: 'square', maxwidth: 320 },
    headers: { 'User-Agent': 'WordPress/7.2; https://reader.example/' },
  });
  expect(response.status()).toBe(200);
  expect(response.headers().vary).toMatch(/User-Agent/i);
  const card = await response.json();
  expect([card.width, card.height]).toEqual([320, 320]);
  const html = await page.evaluate(source => {
    const doc = new DOMParser().parseFromString(source, 'text/html');
    return { original: doc.querySelector('blockquote a').href, frame: doc.querySelector('iframe').src };
  }, card.html);
  expect(html.original).toBe(url);
  const src = new URL(html.frame);
  expect(src.pathname).toBe('/embed/wordpress/blog/stress-test/');
  expect(src.searchParams.get('shape')).toBe('square');
  const frameURL = new URL(src.pathname + src.search, baseURL);
  frameURL.hash = '?secret=wpTest72';
  // WordPress uses an opaque sandbox and handles navigation in the reader page.
  await page.setContent(`<iframe width="320" height="320" sandbox="allow-scripts" src="${frameURL.href}"></iframe>`);
  const link = page.frameLocator('iframe').getByRole('link', { name: card.title });
  await expect(link).toBeVisible();
  await page.evaluate(() => {
    const frame = document.querySelector('iframe').contentWindow;
    window.wpReplies = {};
    window.addEventListener('message', event => {
      if (event.source === frame && event.data?.secret === 'wpTest72') {
        window.wpReplies[event.data.message] = event.data.value;
      }
    });
    frame.postMessage({ message: 'ready', secret: 'wpTest72' }, '*');
  });
  await expect.poll(() => page.evaluate(() => window.wpReplies.height)).toBe(320);
  await link.click();
  await expect.poll(() => page.evaluate(() => window.wpReplies.link)).toBe(new URL('/blog/stress-test/', baseURL).href);
});
