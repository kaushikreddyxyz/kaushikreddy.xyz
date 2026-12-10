import { expect, test } from '@playwright/test';

test('crosspost icons follow mobile footnotes and highlight without a tooltip', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/blog/localizing-factual-recall/');
  const notes = page.locator('.post-content [data-footnotes]');
  const row = page.locator('.post-crossposts');
  await expect(notes).toBeVisible();
  await expect(row).toHaveText('Crossposted');
  const footnotes = await notes.boundingBox();
  expect((await row.boundingBox()).y).toBeGreaterThanOrEqual(footnotes.y + footnotes.height);

  const scholar = row.getByRole('link', { name: 'Google Scholar' });
  await expect(scholar.locator('img')).toHaveCSS('filter', 'none');
  await expect(scholar.locator('img')).toHaveCSS('opacity', '1');
  await scholar.hover();
  await expect(scholar).toHaveCSS('background-size', '100% 100%');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
});
