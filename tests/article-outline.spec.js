import { expect, test } from '@playwright/test';

test('a long H5 opens its full outline path and wraps within its highlight', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 812 });
  const slug = 'how-sample-size-changes-the-weight-of-the-prior-in-the-posterior-mean';
  await page.goto('/blog/stress-test/#' + slug);
  const nav = page.getByRole('navigation', { name: 'On this page' });
  await nav.locator('summary').click();
  const active = nav.locator('[aria-current="location"]');
  await expect(active).toHaveAttribute('href', '#' + slug);
  await expect(nav.getByRole('button', { expanded: true })).toHaveCount(3);
  await page.evaluate(() => document.fonts.ready);
  const box = await active.evaluate(link => {
    const row = link.closest('.outline-row').getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(link);
    const text = range.getBoundingClientRect();
    return {
      lines: range.getClientRects().length,
      fits: text.left >= row.left && text.right <= row.right,
      centerOffset: (text.top + text.bottom - row.top - row.bottom) / 2,
    };
  });
  expect(box.lines).toBeGreaterThan(1);
  expect(box.fits).toBe(true);
  expect(Math.abs(box.centerOffset)).toBeLessThan(2);
});

test('a deep link opens its branch and a reader can explore another branch', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/blog/localizing-factual-recall/#the-key-value-interpretation');
  const outline = page.getByRole('navigation', { name: 'On this page' });
  const current = outline.locator('[aria-current="location"]');
  await expect(current).toHaveText('The key-value interpretation');
  const questions = outline.getByRole('button', { name: 'Subsections of Open Questions' });
  await expect(questions).toHaveAttribute('aria-expanded', 'false');
  await questions.focus();
  await questions.press('Space');
  await expect(questions).toHaveAttribute('aria-expanded', 'true');
  await expect(current).toHaveText('The key-value interpretation');
  const child = outline.getByRole('link', { name: 'Can we move beyond rank-one edits?' });
  await child.click();
  await expect(current).toHaveText('Can we move beyond rank-one edits?');
  await page.goBack();
  await expect(current).toHaveText('The key-value interpretation');
});

test('the phone outline opens at the current heading on the stress-test page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 812 });
  await page.goto('/blog/stress-test/#odd-sizes');
  const nav = page.getByRole('navigation', { name: 'On this page' });
  const current = nav.locator('[aria-current="location"]');
  const headings = await page.locator('.post-content :is(h2,h3,h4,h5,h6)[id]').evaluateAll(nodes =>
    nodes.filter(node => !node.closest('[data-footnotes], .sidenote')).map(node => node.id)
  );
  const targets = await nav.locator('a').evaluateAll(links =>
    links.map(link => decodeURIComponent(link.hash.slice(1)))
  );
  expect(targets).toEqual(headings);
  expect(new Set(targets).size).toBe(targets.length);
  await expect(current).toHaveText('Odd Sizes');
  await nav.locator('summary').click();
  await expect.poll(() => current.evaluate(link => {
    const row = link.getBoundingClientRect();
    const list = link.closest('.outline-scroll').getBoundingClientRect();
    return row.top >= list.top - 1 && row.bottom <= list.bottom + 1;
  })).toBe(true);
  await nav.getByRole('link', { name: 'Images and Figures' }).click();
  await expect(page).toHaveURL(/#images-and-figures$/);
  await expect(nav.locator('details')).not.toHaveAttribute('open');
});
