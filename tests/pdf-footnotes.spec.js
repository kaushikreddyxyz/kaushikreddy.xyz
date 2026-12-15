import { expect, test } from '@playwright/test';
import { paginateFootnotes } from '../scripts/pdf-footnotes.mjs';

test('print layout reserves room on the citing page and preserves both links', async ({ page }) => {
  await page.setContent(`
    <article class="post">
      <header class="post-header"><h1>Paper</h1></header>
      <div class="post-content">
        <p style="height: 420px">First<a id="r1" data-footnote-ref href="#n1">1</a></p>
        <h2>Second section</h2>
        <p style="height: 330px">Second<a id="r2" data-footnote-ref href="#n2">2</a></p>
        <section data-footnotes><ol>
          <li id="n1" style="height: 75px"><a data-footnote-backref href="#r1">1</a>Note one</li>
          <li id="n2" style="height: 75px"><a data-footnote-backref href="#r2">2</a>Note two</li>
        </ol></section>
      </div>
    </article>`);
  await page.addStyleTag({ path: 'src/styles/pdf.css' });
  await page.evaluate(paginateFootnotes);
  const sheets = page.locator('.pdf-page');
  await expect(sheets).toHaveCount(2);
  await expect(sheets.last().locator('h2')).toHaveText('Second section');
  for (const sheet of await sheets.all()) {
    const ref = sheet.locator('[data-footnote-ref]');
    const note = sheet.locator(await ref.getAttribute('href'));
    await expect(note.locator('a')).toHaveAttribute('href', '#' + await ref.getAttribute('id'));
    const bounds = await sheet.boundingBox();
    const footer = await note.boundingBox();
    const body = await sheet.locator('p').boundingBox();
    expect(body.y + body.height).toBeLessThan(footer.y);
    expect(footer.y + footer.height).toBeCloseTo(bounds.y + bounds.height, 0);
  }
});
