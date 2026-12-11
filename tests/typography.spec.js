import { expect, test } from '@playwright/test';

test('menu and article titles use the registered Suisse Works Book face', async ({ page }) => {
  for (const [path, selector] of [
    ['/blog/', '.blog-entry h2'],
    ['/blog/localizing-factual-recall/', '.outline-title'],
  ]) {
    await page.goto(path);
    for (const title of [page.locator('h1').first(), page.locator(selector).first()]) {
      await expect(title).toHaveCSS('font-family', /^"?Suisse Works"?,/);
      await expect(title).toHaveCSS('font-weight', '450');
    }
    const weights = await page.evaluate(async () =>
      (await document.fonts.load('450 16px "Suisse Works"', 'Book')).map(face => face.weight)
    );
    expect(weights).toContain('450');
  }
});

test('regular Fragment text shares the reading weight and stretch across articles and controls', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/blog/stress-test/');
  const prose = page.locator('.post-content > p').first();
  await expect(prose).toHaveCSS('font-weight', '375');
  const family = await prose.evaluate(el => getComputedStyle(el).fontFamily);
  const transform = await prose.evaluate(el => getComputedStyle(el).transform);
  expect(transform).not.toBe('none');
  for (const selector of ['td .reading-text', '.footnote-body > p', '.outline-label']) {
    const text = page.locator(selector).first();
    await expect(text).toHaveCSS('font-family', family);
    await expect(text).toHaveCSS('font-weight', '375');
    await expect(text).toHaveCSS('transform', transform);
  }

  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const dialog = page.getByRole('dialog');
  for (const selector of ['.kbar-input', '.kbar-mode-group .ui-text', '.kbar-full-search .ui-text']) {
    const text = dialog.locator(selector).first();
    await expect(text).toHaveCSS('font-family', family);
    await expect(text).toHaveCSS('font-weight', '375');
    await expect(text).toHaveCSS('scale', '1 1.07');
  }
  await expect(dialog.locator('.kbar-mode-group button').first()).toHaveCSS('scale', 'none');
});
