import { expect, test } from '@playwright/test';

test('a delayed outline module leaves the first mobile heading in place', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let release;
  const scriptsReady = new Promise(resolve => { release = resolve; });
  await page.route('**/*', async route => {
    if (route.request().resourceType() === 'script') await scriptsReady;
    await route.continue();
  });
  await page.goto('/blog/localizing-factual-recall/', { waitUntil: 'commit' });
  const heading = page.locator('#motivation');
  const outline = page.locator('.article-outline');
  // Measure relative to the article header so fallback font swaps cannot
  // masquerade as an outline shift. WebKit waits for load in fonts.ready.
  const gap = () => heading.evaluate(el => {
    const header = el.closest('article').querySelector('.post-header');
    return el.getBoundingClientRect().top - header.getBoundingClientRect().bottom;
  });
  let initialGap;
  try {
    await expect(heading).toBeVisible();
    await expect(outline).not.toHaveAttribute('data-ready', '');
    initialGap = await gap();
  } finally {
    release();
  }
  await expect(outline).toHaveAttribute('data-ready', '');
  await expect.poll(gap).toBeCloseTo(initialGap, 0);
});

test('the desktop outline aligns with its first heading and the mobile outline stays out of the prose', async ({ page }) => {
  for (const path of ['/blog/stress-test/', '/blog/lorem-ipsum/']) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(path);
    const outline = page.getByRole('navigation', { name: 'Article outline' });
    const firstLink = outline.locator('.outline-row a').first();
    await expect(outline.locator('.outline-row a[aria-current]')).toHaveCount(0);
    const title = outline.locator('.outline-title');
    await expect(title).toHaveAttribute('aria-current', 'location');
    await expect(title).not.toHaveCSS('border-inline-start-color', 'rgba(0, 0, 0, 0)');
    await expect(title).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    const arrow = outline.locator('summary');
    const fill = await title.evaluate(el => getComputedStyle(el).backgroundColor);
    await expect(arrow).toHaveCSS('background-color', fill);
    const first = page.locator(await firstLink.getAttribute('href'));
    const offset = async () => {
      const heading = await first.boundingBox();
      const nav = await outline.boundingBox();
      return nav.y - heading.y;
    };
    await expect.poll(() => offset()).toBeCloseTo(0, 0);
    await first.evaluate(el => el.scrollIntoView());
    await expect(firstLink).toHaveAttribute('aria-current', 'location');
    await expect(title).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await arrow.hover();
    await expect(arrow).toHaveCSS('background-color', fill);
    await expect(title).toHaveCSS('background-color', fill);
    await page.mouse.move(0, 0);
    await expect(arrow).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.setViewportSize({ width: 390, height: 812 });
    await expect(outline).toBeHidden();
    await expect(page.locator('.post-content .article-outline')).toHaveCount(0);
    await first.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().bottom));
    await expect(outline).toBeVisible();
    const chrome = await page.locator('.topbar').boundingBox();
    expect((await outline.boundingBox()).y).toBeCloseTo(chrome.y + chrome.height, 0);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(outline).toBeHidden();
  }
});

test('short articles start without an outline and remember an explicit choice', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/research/sae-feature-geometry/');
  const nav = page.locator('.article-outline');
  const heading = page.locator('.post-content h2').first();
  await expect(nav).toBeHidden();
  const chrome = await page.locator('.topbar').boundingBox();
  await expect(heading).toHaveCSS('scroll-margin-top', (chrome.height + 10) + 'px');

  await page.getByRole('button', { name: 'Show outline' }).click();
  await expect(nav).toBeVisible();
  await expect(nav.locator('details')).toHaveAttribute('open', '');
  await expect(nav.getByRole('link', { name: 'Abstract' })).toBeVisible();
  await page.reload();
  await expect(nav).toBeVisible();

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(nav).toBeVisible();
  await expect(nav.locator('details')).toHaveAttribute('open', '');
  await expect(page.getByRole('button', { name: 'Hide outline' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show outline' })).toHaveCount(0);
  // Old opt-outs cannot strand a long article without an outline.
  await page.evaluate(() => localStorage.setItem('outline:/blog/localizing-factual-recall/', 'false'));
  await page.goto('/blog/localizing-factual-recall/');
  await expect(nav).toBeVisible();
  await page.goto('/notes/on-reading-slowly/');
  await expect(nav).toHaveCount(0);
  await expect(page.locator('.show-outline')).toHaveCount(0);
});

test('the title divider tracks the article while its outline is closed or open', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/blog/localizing-factual-recall/');
  const nav = page.locator('.article-outline');
  const summary = nav.locator('summary');
  const label = summary.locator('.outline-caption');
  const progress = nav.locator('progress');
  const title = page.locator('.post-header h1');
  await expect(nav.locator('.outline-title')).toBeHidden();
  await expect(page.locator('.show-outline')).toHaveCount(0);
  const heading = page.locator('#background-transformer-mlp-layers-as-key-value-memories');
  await expect(label).toHaveCSS('font-family', await title.evaluate(el => getComputedStyle(el).fontFamily));
  await expect(label).toHaveCSS('font-weight', await title.evaluate(el => getComputedStyle(el).fontWeight));
  await expect(nav).toBeHidden();
  await expect(progress).toHaveJSProperty('value', 0);

  await heading.evaluate(el => el.scrollIntoView());
  await expect(nav.getByRole('progressbar', { name: 'Article reading progress' })).toBeVisible();
  const value = () => progress.evaluate(el => el.value);
  await expect.poll(value).toBeGreaterThan(0);
  expect(await value()).toBeLessThan(100);
  const headerBox = await summary.boundingBox();
  const lineBox = await progress.boundingBox();
  const trackHeight = await summary.evaluate(el => parseFloat(getComputedStyle(el).borderBottomWidth));
  const trackCenter = headerBox.y + headerBox.height - trackHeight / 2;
  expect(Math.abs(trackCenter - (lineBox.y + lineBox.height / 2))).toBeLessThan(0.1);
  expect((await heading.boundingBox()).y).toBeGreaterThan(headerBox.y + headerBox.height);
  await expect(label).toHaveText('Background: Transformer MLP Layers as Key-Value Memories');
  expect(await label.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  await expect(label).toHaveCSS('mask-image', /linear-gradient/);
  await summary.click();
  await expect(nav.locator('details')).toHaveAttribute('open', '');
  await expect(label).toHaveText('Article outline');
  await expect(nav.locator('[aria-current]')).toHaveText('Background: Transformer MLP Layers as Key-Value Memories');
  expect((await summary.boundingBox()).height).toEqual(headerBox.height);
  await expect(progress).toBeVisible();
  await nav.locator('a[href="#causal-tracing"]').click();
  await expect(label).toHaveText('Causal Tracing');
  await page.locator('#evaluation').evaluate(el => el.scrollIntoView());
  await expect(label).toHaveText('Evaluation');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(progress).toHaveJSProperty('value', 100);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(progress).toHaveJSProperty('value', 0);
});

test('a long H5 opens its full outline path and wraps within its highlight', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 812 });
  const slug = 'how-sample-size-changes-the-weight-of-the-prior-in-the-posterior-mean';
  await page.goto('/blog/stress-test/#' + slug);
  const nav = page.getByRole('navigation', { name: 'Article outline' });
  await nav.locator('summary').click();
  const active = nav.locator('[aria-current="location"]');
  await expect(active).toHaveAttribute('href', '#' + slug);
  await expect(nav.getByRole('button', { expanded: true })).toHaveCount(3);
  await page.evaluate(() => document.fonts.ready);
  const label = active.locator('.outline-label');
  const bodyStyle = await page.locator('.post-content > p').first().evaluate(el => {
    const { fontFamily, fontWeight, transform } = getComputedStyle(el);
    return { fontFamily, fontWeight, transform };
  });
  await expect(label).toHaveCSS('font-family', bodyStyle.fontFamily);
  await expect(label).toHaveCSS('font-weight', bodyStyle.fontWeight);
  await expect(label).toHaveCSS('transform', bodyStyle.transform);
  const box = await label.evaluate(el => {
    const row = el.closest('.outline-row').getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(el);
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
  const outline = page.getByRole('navigation', { name: 'Article outline' });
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
  const nav = page.getByRole('navigation', { name: 'Article outline' });
  const current = nav.locator('[aria-current="location"]');
  const headings = await page.locator('.post-content :is(h2,h3,h4,h5,h6)[id]').evaluateAll(nodes =>
    nodes.filter(node => !node.closest('[data-footnotes], .sidenote')).map(node => node.id)
  );
  const targets = await nav.locator('.outline-row a').evaluateAll(links =>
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

test('the collapsed bar opens in place across its width and section links navigate', async ({ page }) => {
  for (const width of [320, 390, 768, 1024]) {
    await page.setViewportSize({ width, height: 812 });
    await page.goto('/blog/localizing-factual-recall/#evaluation');
    const nav = page.getByRole('navigation', { name: 'Article outline' });
    const summary = nav.locator('summary');
    const panel = nav.locator('details');
    await page.evaluate(() => document.fonts.ready);
    await expect(summary).toHaveText('Evaluation');
    await expect(nav.locator('.outline-title')).toBeHidden();
    const initialScroll = await page.evaluate(() => window.scrollY);
    const box = await summary.boundingBox();
    for (const x of [8, box.width / 2, box.width - 18]) {
      await summary.click({ position: { x, y: box.height / 2 } });
      await expect(panel).toHaveJSProperty('open', true);
      await expect(summary).toHaveText('Article outline');
      await expect(nav.locator('[aria-current]')).toHaveText('Evaluation');
      await expect(page).toHaveURL(/#evaluation$/);
      expect(await page.evaluate(() => window.scrollY)).toBeCloseTo(initialScroll, 0);
      await summary.click();
      await expect(summary).toHaveText('Evaluation');
    }
    await summary.press('Enter');
    await nav.getByRole('link', { name: 'Causal Tracing', exact: true }).click();
    await expect(page).toHaveURL(/#causal-tracing$/);
    await expect(panel).toHaveJSProperty('open', false);
    await expect(summary).toHaveText('Causal Tracing');
    await expect(page.locator('#causal-tracing')).toBeInViewport();
    await summary.press('Space');
    await expect(nav.locator('[aria-current]')).toHaveText('Causal Tracing');
    await summary.press('Escape');
    await expect(panel).toHaveJSProperty('open', false);
  }
});

test('a collapsed desktop title opens the outline and the expanded title links to the top', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 850 });
  await page.goto('/blog/localizing-factual-recall/#evaluation');
  const nav = page.getByRole('navigation', { name: 'Article outline' });
  const panel = nav.locator('details');
  await page.evaluate(() => document.fonts.ready);
  const initialScroll = await page.evaluate(() => window.scrollY);
  await nav.locator('summary').click();
  await expect(panel).toHaveJSProperty('open', false);
  await nav.locator('.outline-caption').click();
  await expect(panel).toHaveJSProperty('open', true);
  await expect(page).toHaveURL(/#evaluation$/);
  expect(await page.evaluate(() => window.scrollY)).toBeCloseTo(initialScroll, 0);
  await nav.locator('.outline-title').click();
  await expect(page).toHaveURL(/#article:title$/);
  await expect(page.locator('.post-header h1')).toBeInViewport();
});
