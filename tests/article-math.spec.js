import { expect, test } from '@playwright/test';

test('mobile inline fractions and subscripts sit on the prose baseline', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/blog/stress-test/');
  await page.evaluate(() => document.fonts.ready);
  const paragraph = page.locator('.post-content p').filter({ hasText: 'A second inline expression' }).first();
  const offsets = await paragraph.locator('.katex').evaluateAll(equations => equations.map(equation => {
    // The top of an empty inline block of zero height is the line's baseline.
    const inside = document.createElement('span');
    inside.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
    const outside = inside.cloneNode();
    equation.querySelector('.katex-html').append(inside);
    equation.after(outside);
    const offset = outside.getBoundingClientRect().top - inside.getBoundingClientRect().top;
    inside.remove();
    outside.remove();
    return Math.abs(offset);
  }));
  expect(offsets).toHaveLength(2);
  for (const offset of offsets) expect(offset).toBeLessThan(0.5);
});
