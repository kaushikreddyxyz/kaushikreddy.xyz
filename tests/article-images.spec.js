import { expect, test } from '@playwright/test';

// The preload scanner sees the original HTML, before any article scripts run.
test.use({ javaScriptEnabled: false });

test('Markdown and HTML figures arrive with loading hints and dimensions', async ({ page }) => {
  await page.goto('/blog/stress-test/', { waitUntil: 'domcontentloaded' });
  const markdown = page.getByRole('img', { name: 'A wide diagram spanning the full text measure' });
  const html = page.getByRole('img', { name: 'Tall flowchart figure' });
  for (const image of [markdown, html]) {
    await expect(image).toHaveAttribute('loading', 'lazy');
    await expect(image).toHaveAttribute('decoding', 'async');
  }
  await expect(markdown).toHaveAttribute('width', '1600');
  await expect(markdown).toHaveAttribute('height', '900');
  await expect(html).toHaveAttribute('width', '340');
  await expect(html).toHaveAttribute('height', '558');
});
