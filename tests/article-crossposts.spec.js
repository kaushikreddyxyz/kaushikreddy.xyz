import { expect, test } from '@playwright/test';

test('profile icons render once in the shared footer without JavaScript or icon requests', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 320, height: 720 }, javaScriptEnabled: false });
  try {
    await page.route('**/icons/**', route => route.abort());
    const names = ['Cal', 'GitHub', 'Hugging Face', 'X', 'LessWrong', 'Scholar', 'LinkedIn'];
    for (const path of ['/', '/blog/localizing-factual-recall/', '/search/']) {
      await page.goto(path);
      const footer = page.getByRole('contentinfo');
      await expect(page.locator('a[rel~="me"]')).toHaveCount(names.length);
      for (const name of names) {
        const svg = footer.getByRole('link', { name, exact: true }).locator('svg');
        await expect(svg).toBeVisible();
        await expect(svg).toHaveAttribute('aria-hidden', 'true');
      }
      expect(await footer.evaluate(el => el.scrollWidth)).toBeLessThanOrEqual(320);
    }
  } finally {
    await page.close();
  }
});

test('crosspost icons follow mobile footnotes and reveal their colors without a tooltip', async ({ page, request }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/blog/localizing-factual-recall/');
  const notes = page.locator('.post-content [data-footnotes]');
  const row = page.locator('.post-crossposts');
  await expect(notes).toBeVisible();
  await expect(row).toHaveText('Crossposted');
  const footnotes = await notes.boundingBox();
  expect((await row.boundingBox()).y).toBeGreaterThanOrEqual(footnotes.y + footnotes.height);

  const { posts } = await (await request.get('/catalog.json')).json();
  const { mirrors } = posts.find(post => post.url === page.url());
  expect(mirrors.length).toBeGreaterThan(0);
  const links = row.getByRole('link');
  await expect(links).toHaveCount(mirrors.length);
  for (const [i, mirror] of mirrors.entries()) {
    const link = links.nth(i);
    await expect(link).toHaveAccessibleName(/\S/);
    await expect(link).toHaveJSProperty('href', mirror.url);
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
