import { expect, test } from '@playwright/test';

for (const [platform, modifier] of [['macOS', 'metaKey'], ['Linux', 'ctrlKey']]) {
  test(`the print shortcut on ${platform} follows the article PDF and respects editing and dialogs`, async ({ page }) => {
    // The dev server has no generated files. Give it a manual PDF destination.
    await page.addInitScript(platform => {
      Object.defineProperty(navigator, 'userAgentData', { value: { platform } });
    }, platform);
    await page.route('**/notes/on-reading-slowly/', async route => {
      const response = await route.fetch();
      const html = (await response.text()).replace(/<span class="pdf-link">.*?<\/span>/s, '');
      const link = '<span class="pdf-link"><a target="_blank" href="/custom.pdf">PDF</a></span>';
      await route.fulfill({ response, body: html.replace('</h1>', '</h1>' + link) });
    });
    await page.goto('/notes/on-reading-slowly/');
    await expect(page.locator('.pdf-link a')).toHaveAttribute('aria-keyshortcuts', /^(Meta|Control)\+P$/);
    const result = await page.evaluate(modifier => {
      const clicks = [];
      document.addEventListener('click', event => {
        if (!event.target.matches('.pdf-link a')) return;
        event.preventDefault();
        clicks.push(event.target.pathname);
      });
      const intercepted = (el, options = {}) => !el.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'p', [modifier]: true, bubbles: true, cancelable: true, ...options,
      }));
      const body = document.body;
      const editor = body.appendChild(document.createElement('div'));
      editor.contentEditable = 'true';
      const checks = [
        intercepted(body),
        intercepted(body, { shiftKey: true }),
        intercepted(body, { altKey: true }),
        intercepted(body, { metaKey: true, ctrlKey: true }),
        intercepted(editor),
        intercepted(body.appendChild(document.createElement('textarea'))),
      ];
      body.appendChild(document.createElement('dialog')).showModal();
      checks.push(intercepted(body));
      return { checks, clicks };
    }, modifier);
    expect(result).toEqual({ checks: [true, false, false, false, false, false, false], clicks: ['/custom.pdf'] });
  });
}

test('ordinary pages retain browser printing', async ({ page }) => {
  await page.goto('/');
  for (const key of ['metaKey', 'ctrlKey']) {
    expect(await page.evaluate(key => document.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'p', [key]: true, cancelable: true,
    })), key)).toBe(true);
  }
});
