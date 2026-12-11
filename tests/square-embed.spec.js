import { expect, test } from '@playwright/test';

test('a square embed honors both limits and fits its host column', async ({ page, request, baseURL }) => {
  await page.goto('/blog/localizing-factual-recall/');
  const url = await page.locator('meta[property="og:url"]').getAttribute('content');
  const square = async (limits = {}) => {
    const result = await request.get('/oembed', { params: { url, shape: 'square', ...limits } });
    expect(result.status()).toBe(200);
    return result.json();
  };
  const card = await square();
  expect(card.width).toBe(360);
  expect(card.height).toBe(card.width);
  for (const limits of [{ maxwidth: 300, maxheight: 450 }, { maxwidth: 450, maxheight: 300 }]) {
    const limited = await square(limits);
    expect([limited.width, limited.height]).toEqual([300, 300]);
  }

  // Exercise the current build even when its canonical URL points to a deployed host.
  await page.setContent('<main style="width:500px">' +
    card.html.replace(new URL(url).origin, new URL(baseURL).origin) + '</main>');
  const frame = page.locator('iframe');
  const link = page.frameLocator('iframe').getByRole('link', { name: card.title });
  await expect(link).toBeVisible();
  for (const width of [360, 300]) {
    await page.locator('main').evaluate((el, w) => { el.style.width = w + 'px'; }, width);
    await expect(frame).toHaveCSS('width', width + 'px');
    await expect(frame).toHaveCSS('height', width + 'px');
    await expect(link).toHaveCSS('height', width + 'px');
  }
});
