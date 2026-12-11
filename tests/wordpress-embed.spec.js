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
  await page.goto(new URL(src.pathname + src.search, baseURL).href);
  await expect(page.getByRole('link', { name: card.title })).toBeVisible();
});
