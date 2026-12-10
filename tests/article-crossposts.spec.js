import { expect, test } from '@playwright/test';

test('crosspost icons follow mobile footnotes and reveal their colors without a tooltip', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/blog/localizing-factual-recall/');
  const notes = page.locator('.post-content [data-footnotes]');
  const row = page.locator('.post-crossposts');
  await expect(notes).toBeVisible();
  await expect(row).toHaveText('Crossposted');
  const footnotes = await notes.boundingBox();
  expect((await row.boundingBox()).y).toBeGreaterThanOrEqual(footnotes.y + footnotes.height);

  for (const name of ['Google Scholar', 'PDF']) {
    const link = row.getByRole('link', { name });
    const icon = link.locator('.brand-icon');
    await expect(icon).toHaveCSS('filter', 'grayscale(1)');
    await expect(icon).toHaveCSS('opacity', '0.55');
    await link.hover();
    await expect(icon).toHaveCSS('filter', 'none');
    await expect(icon).toHaveCSS('opacity', '1');
    await expect(link).toHaveCSS('background-image', 'none');
    await expect(page.getByRole('tooltip')).toHaveCount(0);
  }
});
