import { expect, test } from '@playwright/test';

test('agent guide offers copyable settings and opt-in editor setup links', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async value => { window.copiedMcp = value; } },
    });
  });
  await page.goto('/agents/');
  const url = await page.locator('link[rel="mcp-server"]').getAttribute('href');
  const copy = async name => {
    await page.getByRole('button', { name: 'Copy ' + name, exact: true }).click();
    return page.evaluate(() => window.copiedMcp);
  };
  expect(await copy('MCP URL')).toBe(url);
  const details = page.locator('.agent-guide details');
  await expect(details).not.toHaveAttribute('open', '');
  await details.locator('summary').click();
  const configs = {};
  for (const client of ['Claude Code', 'Cursor', 'VS Code']) {
    const json = await copy(client + ' configuration');
    const section = details.locator('section').filter({ hasText: client });
    expect(JSON.parse(await section.locator('pre').textContent())).toEqual(JSON.parse(json));
    configs[client] = JSON.parse(json);
  }
  const http = { type: 'http', url };
  expect(configs['Claude Code']).toEqual({ mcpServers: { kaushik: http } });
  expect(configs.Cursor).toEqual({ mcpServers: { kaushik: { url } } });
  expect(configs['VS Code']).toEqual({ servers: { kaushik: http } });
  const link = async name => new URL(await page.getByRole('link', { name: 'Open in ' + name }).getAttribute('href'));
  const cursor = await link('Cursor');
  expect(cursor.searchParams.get('name')).toBe('kaushik');
  expect(JSON.parse(Buffer.from(cursor.searchParams.get('config'), 'base64').toString())).toEqual({ url });
  const vscode = await link('VS Code');
  expect(JSON.parse(decodeURIComponent(vscode.search.slice(1)))).toEqual({ name: 'kaushik', ...http });
  await page.setViewportSize({ width: 375, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
