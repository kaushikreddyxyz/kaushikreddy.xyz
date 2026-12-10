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
