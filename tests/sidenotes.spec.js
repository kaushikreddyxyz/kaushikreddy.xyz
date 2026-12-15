import { expect, test } from '@playwright/test';

for (const width of [390, 1440]) {
  test(`individual footnote links land on the visible note at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    const path = '/blog/localizing-factual-recall/';
    for (const [id, phrase] of [['tracing-passes', 'Gaussian noise'], ['memit', 'Mass-Editing Memory']]) {
      const hash = '#user-content-fn-' + id;
      await page.goto(path + hash);
      const target = page.locator(hash);
      await expect(target).toHaveCount(1);
      await expect(target).toBeInViewport();
      await expect(target).toContainText(phrase);
    }
  });
}

test('hover and focus pair each margin note with its own reference', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/blog/stress-test/');
  const repeated = page.locator('a[data-footnote-ref][id^="user-content-fnref-reused"]');
  const marker = repeated.nth(1);
  await expect(marker).toHaveAttribute('aria-details', /.+/);
  const note = page.locator('#' + await marker.getAttribute('aria-details'));
  await expect(note).toBeVisible();
  const number = note.getByRole('link', { name: /Copy link to footnote/ });
  const transparent = 'rgba(0, 0, 0, 0)';
  await expect(number).toHaveCSS('background-color', transparent);
  await expect(number).toHaveCSS('border-inline-start-color', transparent);
  const height = await note.evaluate(el => el.offsetHeight);
  const proseColor = await marker.evaluate(el => getComputedStyle(el.parentElement).color);
  await expect(marker).toHaveCSS('color', proseColor);
  await expect(marker).toHaveCSS('border-bottom-color', 'rgba(0, 0, 0, 0)');
  const markerHeight = await marker.evaluate(el => el.getBoundingClientRect().height);

  await marker.hover();
  expect(await marker.evaluate(el => el.getBoundingClientRect().height)).toBe(markerHeight);
  await expect(note).toHaveAttribute('data-note-active', '');
  await expect(repeated.first()).not.toHaveAttribute('data-note-active', '');
  await expect(number).not.toHaveCSS('background-color', transparent);
  await expect(note).toHaveCSS('background-color', transparent);
  expect(await note.evaluate(el => getComputedStyle(el, '::before').content)).toBe('none');
  expect(await note.evaluate(el => el.offsetHeight)).toBe(height);

  await page.mouse.move(0, 0);
  await expect(note).not.toHaveAttribute('data-note-active', '');
  await expect(number).toHaveCSS('background-color', transparent);
  await note.hover();
  await expect(marker).toHaveAttribute('data-note-active', '');
  await number.hover();
  await expect(number).toHaveCSS('background-image', 'none');
  await expect(number).not.toHaveCSS('background-color', transparent);
  await expect(marker).toHaveCSS('border-bottom-color', await number.evaluate(el => getComputedStyle(el).borderInlineStartColor));
  await number.click();
  await page.mouse.move(0, 0);
  await expect(number).toHaveCSS('background-color', transparent);
  await page.keyboard.press('Tab');
  await number.focus();
  await expect(number).toBeFocused();
  await expect(marker).toHaveAttribute('data-note-active', '');
  await marker.focus();
  await expect(note).toHaveAttribute('data-note-active', '');
  await page.locator('.site-name').focus();
  await expect(note).not.toHaveAttribute('data-note-active', '');
});

test('number chiplets match across the sidenote rail and endnote list', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.goto('/blog/stress-test/');
  const rail = page.locator('.sidenote-rail');
  const markers = rail.locator('.sidenote-number');
  const list = page.locator('section[data-footnotes]');
  await expect(markers.first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const metrics = el => {
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    return {
      number: el.textContent,
      width: Math.round(box.width), height: Math.round(box.height),
      font: style.fontFamily, size: style.fontSize,
      ruleWidth: style.borderInlineStartWidth, stretch: getComputedStyle(el.firstElementChild).scale,
    };
  };
  const count = await markers.count();
  expect(count).toBeGreaterThanOrEqual(100);
  const numbers = [0, 9, 99];
  const side = await Promise.all(numbers.map(i => markers.nth(i).evaluate(metrics)));
  expect(side[0].width).toBeLessThan(side[1].width);
  expect(side[1].width).toBeLessThan(side[2].width);
  const last = await rail.locator('.sidenote').last().boundingBox();
  expect(last.x + last.width).toBeLessThan(1200);

  await page.setViewportSize({ width: 1150, height: 900 });
  await expect(list).toBeVisible();
  await expect(markers.first()).toBeHidden();
  const end = await Promise.all(numbers.map(i => list.locator('a[data-footnote-backref]').nth(i).evaluate(metrics)));
  expect(side).toEqual(end);

  await page.setViewportSize({ width: 1200, height: 900 });
  await expect(list).toBeHidden();
  await expect(markers.first()).toBeVisible();
  await expect(markers).toHaveCount(count);
});

test.describe('with JavaScript disabled', () => {
  test.use({ javaScriptEnabled: false });

  test('the leading numbered chip returns to the marker with the keyboard', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 812 });
    await page.goto('/blog/localizing-factual-recall/');
    const marker = page.locator('a[data-footnote-ref]').first();
    const target = await marker.getAttribute('href');
    const back = '#' + await marker.getAttribute('id');
    await marker.click();
    await expect(page).toHaveURL(url => url.hash === target);
    const chip = page.locator(target + ' > a:first-child[data-footnote-backref]');
    await expect(chip).toHaveText(await marker.innerText());
    await chip.press('Enter');
    await expect(page).toHaveURL(url => url.hash === back);
  });
});

test('clicking an endnote returns to its marker and double-clicking selects text', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 812 });
  await page.goto('/blog/localizing-factual-recall/');
  const marker = page.locator('a[data-footnote-ref]').first();
  const target = await marker.getAttribute('href');
  const back = '#' + await marker.getAttribute('id');
  await expect(page.locator('.sidenote').first()).toBeHidden();
  await marker.click();
  await expect(page).toHaveURL(url => url.hash === target);
  const word = page.locator(target).getByText('Circuits', { exact: true });
  await page.clock.install();
  await word.dblclick();
  await page.clock.fastForward(1000);
  await expect(page).toHaveURL(url => url.hash === target);
  expect(await page.evaluate(() => window.getSelection().toString().trim())).toBe('Circuits');
  await page.evaluate(() => window.getSelection().removeAllRanges());
  await page.locator(target + ' .footnote-body').click();
  await page.clock.fastForward(1000);
  await expect(page).toHaveURL(url => url.hash === back);
  await expect(marker).toBeFocused();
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

test('each citation has its own number and returns to its own occurrence', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 812 });
  await page.goto('/blog/stress-test/');
  const markers = page.locator('sup > a[data-footnote-ref]');
  const numbers = await markers.allTextContents();
  expect(numbers).toEqual(numbers.map((_, i) => String(i + 1)));
  await expect(page.locator('[data-footnotes] > ol > li')).toHaveCount(numbers.length);
  const occurrences = page.locator('a[data-footnote-ref][id^="user-content-fnref-reused"]');
  const ids = await occurrences.evaluateAll(links => links.map(link => link.hash));
  expect(new Set(ids).size).toBe(ids.length);
  const firstBody = await page.locator(ids[0] + ' .footnote-body').innerText();
  await expect(page.locator(ids[1] + ' .footnote-body')).toHaveText('Ibid.');
  await expect(page.locator(ids[2] + ' .footnote-body')).toHaveText(firstBody);
  const chip = page.locator(ids[1] + ' > a[data-footnote-backref]');
  await expect(chip).toHaveText(await occurrences.nth(1).innerText());
  await chip.click();
  await expect(page).toHaveURL(url => url.hash === '#user-content-fnref-reused-2');
});

test('embedded links in endnotes keep their own destination', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 812 });
  await page.route('https://example.com/**', route => route.fulfill({ body: 'Linked page' }));
  await page.goto('/blog/stress-test/#user-content-fn-dense-link');
  const link = page.locator('#user-content-fn-dense-link .footnote-body a').first();
  const href = await link.getAttribute('href');
  await link.click();
  await expect(page).toHaveURL(href);
});
