import { expect, test } from '@playwright/test';

test.use({ javaScriptEnabled: false });

test('article tags open a listing that links back to the post', async ({ page }) => {
  const article = '/blog/localizing-factual-recall/';
  await page.goto(article);
  const tag = page.locator('.post-header .tags a').first();
  const label = await tag.innerText();
  expect(label).toMatch(/^#\S/);
  await expect(tag).toHaveAttribute('href', `/tags/${encodeURIComponent(label.slice(1))}/`);
  await tag.click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(label);
  await expect(page.locator(`.blog-entry-link[href="${article}"]`)).toHaveCount(1);
});

test('article tags gain a chip on interaction without shifting the text', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/blog/localizing-factual-recall/');
  await page.evaluate(() => document.fonts.ready);
  const tag = page.locator('.post-header .tags a').first();
  const label = tag.locator('span');
  const size = el => el.evaluate(node => parseFloat(getComputedStyle(node).fontSize));
  expect(await size(tag)).toBeLessThan(await size(page.locator('.post-meta')));
  expect((await tag.boundingBox()).height).toBeGreaterThanOrEqual(44);
  const before = await label.boundingBox();
  await expect(label).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await tag.hover();
  await expect(label).toHaveCSS('border-left-color', 'rgb(42, 122, 87)');
  await expect(label).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  expect(await label.boundingBox()).toEqual(before);
  await page.mouse.move(0, 0);
  await page.keyboard.press('Tab');
  await tag.focus();
  await expect(label).toHaveCSS('border-left-color', 'rgb(42, 122, 87)');
  expect(await label.boundingBox()).toEqual(before);
});
