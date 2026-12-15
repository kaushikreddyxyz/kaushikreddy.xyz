import { expect, test } from '@playwright/test';

test('homepage commands fit one line and selected writing links to the article', async ({ page }) => {
  await page.goto('/');
  const commands = page.locator('.home-quick-links a');
  await expect(commands).toHaveText(['/calendar', '/feedback', '/now']);
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 820 });
    const rows = await commands.evaluateAll(links => new Set(links.map(link => link.offsetTop)).size);
    expect(rows).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  const writing = page.getByRole('region', { name: 'Selected Writing' });
  const first = writing.getByRole('link').first();
  const title = await first.locator('span').innerText();
  await first.click();
  await expect(page.locator('.post-header h1')).toHaveText(title);
});

test('the research listing and publication share the same byline and resources', async ({ page }) => {
  await page.goto('/research/');
  const paper = page.locator('.blog-entry').first();
  const resources = paper.locator('.paper-resources');
  const authors = await resources.locator(':scope > span').first().innerText();
  const links = await resources.locator('a').evaluateAll(items => items.map(link => link.href));
  await paper.locator('.blog-entry-link').click();
  await expect(page.locator('.paper-authors')).toHaveText(authors);
  expect(await page.locator('.post-meta .article-links a').evaluateAll(items => items.map(link => link.href))).toEqual(links);
  await page.goto('/blog/localizing-factual-recall/');
  await expect(page.locator('.paper-byline')).toHaveCount(0);
});
