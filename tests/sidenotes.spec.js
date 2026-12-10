import { expect, test } from '@playwright/test';

test('hover and focus pair each margin note with its own reference', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/blog/stress-test/');
  const repeated = page.locator('a[data-footnote-ref][href="#user-content-fn-reused"]');
  const marker = repeated.nth(1);
  await expect(marker).toHaveAttribute('aria-details', /.+/);
  const note = page.locator('#' + await marker.getAttribute('aria-details'));
  await expect(note).toBeVisible();
  const height = await note.evaluate(el => el.offsetHeight);
  const proseColor = await marker.evaluate(el => getComputedStyle(el.parentElement).color);
  await expect(marker).toHaveCSS('color', proseColor);
  await expect(marker).toHaveCSS('border-bottom-color', 'rgba(0, 0, 0, 0)');
  const markerHeight = await marker.evaluate(el => el.getBoundingClientRect().height);

  await marker.hover();
  expect(await marker.evaluate(el => el.getBoundingClientRect().height)).toBe(markerHeight);
  await expect(note).toHaveAttribute('data-note-active', '');
  await expect(repeated.first()).not.toHaveAttribute('data-note-active', '');
  expect(await note.evaluate(el => getComputedStyle(el, '::before').borderInlineStartWidth)).not.toBe('0px');
  expect(await note.evaluate(el => el.offsetHeight)).toBe(height);

  await page.mouse.move(0, 0);
  await expect(note).not.toHaveAttribute('data-note-active', '');
  await note.hover();
  await expect(marker).toHaveAttribute('data-note-active', '');
  const number = note.getByRole('link', { name: /Copy link to footnote/ });
  await number.hover();
  await expect(number).toHaveCSS('background-image', 'none');
  await expect(number).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(marker).toHaveCSS('border-bottom-color', await note.evaluate(el => getComputedStyle(el, '::before').borderInlineStartColor));
  await number.focus();
  await page.mouse.move(0, 0);
  await expect(marker).toHaveAttribute('data-note-active', '');
  await marker.focus();
  await expect(note).toHaveAttribute('data-note-active', '');
  await page.locator('.site-name').focus();
  await expect(note).not.toHaveAttribute('data-note-active', '');
});

test('phone footnotes retain native marker and backlink navigation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 812 });
  await page.goto('/blog/localizing-factual-recall/');
  const marker = page.locator('a[data-footnote-ref]').first();
  const target = await marker.getAttribute('href');
  const back = '#' + await marker.getAttribute('id');
  await expect(page.locator('.sidenote').first()).toBeHidden();
  await marker.click();
  await expect(page).toHaveURL(url => url.hash === target);
  const link = page.locator(target).locator('a[data-footnote-backref]').first();
  await expect(link).toHaveText(await marker.innerText());
  await link.click();
  await expect(page).toHaveURL(url => url.hash === back);
});

test('the marker and sidenote number copy the reference link while the body stays selectable', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    window.copiedNoteLinks = [];
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async text => { window.copiedNoteLinks.push(text); } },
    });
  });
  await page.goto('/blog/localizing-factual-recall/');
  const marker = page.locator('a[data-footnote-ref]').first();
  await expect(marker).toHaveAttribute('aria-details', /.+/);
  const note = page.locator('#' + await marker.getAttribute('aria-details'));
  const url = page.url() + '#' + await marker.getAttribute('id');
  await marker.click();
  await note.getByRole('link', { name: /Copy link to footnote/ }).click();
  await expect.poll(() => page.evaluate(() => window.copiedNoteLinks)).toEqual([url, url]);
  await note.getByText('Circuits', { exact: true }).dblclick();
  await expect.poll(() => page.evaluate(() => window.getSelection().toString().trim())).toBe('Circuits');
  expect(await page.evaluate(() => window.copiedNoteLinks)).toEqual([url, url]);
});

test('reused footnotes have a numbered backlink for each occurrence', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 812 });
  await page.goto('/blog/stress-test/');
  const note = page.locator('#user-content-fn-reused');
  const marker = page.locator('a[data-footnote-ref][href="#user-content-fn-reused"]').nth(1);
  const number = await marker.innerText();
  const markerId = await marker.getAttribute('id');
  const links = note.locator('a[data-footnote-backref]');
  await expect(links.first()).toHaveText(number);
  await expect(links.nth(1)).toHaveText(number + '.2');
  await links.nth(1).click();
  await expect(page).toHaveURL(url => url.hash === '#' + markerId);
});
