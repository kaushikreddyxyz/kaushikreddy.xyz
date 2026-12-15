import { expect, test } from '@playwright/test';

test('menu and article titles use the registered Suisse Works Book face', async ({ page }) => {
  for (const [path, selector] of [
    ['/blog/', '.blog-entry h2'],
    ['/blog/localizing-factual-recall/', '.outline-caption'],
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

test('narrow phones keep the search icon and its tap target while hiding the label', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  const search = page.getByRole('button', { name: 'Search', exact: true });
  const label = search.locator('.ui-text');
  await expect(label).toBeHidden();
  await expect(search).toHaveAttribute('title', /⌘K|Ctrl\+K/);
  await expect(search.locator('svg')).toBeVisible();
  const target = await search.boundingBox();
  expect(target.width).toBeGreaterThanOrEqual(44);
  expect(target.height).toBeGreaterThanOrEqual(44);
  await expect(page.locator('.site-footer')).not.toContainText('©');
  const links = page.locator('.topbar a, .nav-search, .site-footer a');
  for (const link of await links.all()) {
    await expect(link).toHaveCSS('color', 'rgb(255, 255, 255)');
    const { x, width } = await link.boundingBox();
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x + width).toBeLessThanOrEqual(320);
  }
  await search.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 420, height: 700 });
  await expect(label).toBeHidden();
  await page.setViewportSize({ width: 421, height: 700 });
  await expect(label).toBeVisible();
  await expect(label).toHaveText('Search');
});

test('regular monospace code and wide formulas scroll inside the article', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/blog/stress-test/');
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('pre code').first()).toHaveCSS('font-weight', '400');
  for (const selector of ['pre', '.katex-display > .katex']) {
    const scroll = await page.locator('.post-content ' + selector).first().evaluate(el => {
      el.scrollLeft = 10;
      return el.scrollLeft;
    });
    expect(scroll).toBeGreaterThan(0);
  }
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});

test('wide tables stay on the page without JavaScript', async ({ browser }) => {
  const page = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 320, height: 640 } });
  try {
    await page.goto('/blog/stress-test/');
    await expect(page.locator('.table-scroll table').first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  } finally {
    await page.close();
  }
});
