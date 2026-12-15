import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

const url = JSON.parse(readFileSync('mcp/server.json', 'utf8')).remotes[0].url;

test('guide uses article exports, portable examples and ordinary code copy buttons', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async value => { window.copiedMcp = value; } },
    });
  });
  await page.goto('/');
  await page.locator('footer [data-nosnippet]').getByRole('link', { name: 'AI Agent Guide' }).click();
  await expect(page.getByRole('heading', { name: 'AI Agent Guide', level: 1 })).toBeVisible();
  await expect(page.locator('.post-meta time')).toHaveCount(1);
  await expect(page.locator('.article-exports')).toContainText('Download Markdown');
  await expect(page.locator('.article-outline')).toHaveCount(1);
  const content = page.locator('.agent-guide .post-content');
  await expect(content).not.toContainText(/localhost|127\.0\.0\.1|Easter egg|—|·|Open in (Cursor|VS Code)/i);
  await expect(content.locator('a[href^="cursor:"], a[href^="vscode:"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Copy MCP URL', exact: true }).click();
  expect(await page.evaluate(() => window.copiedMcp)).toBe(url);
  const details = content.locator('details').filter({ hasText: 'Claude Code' });
  await expect(details).not.toHaveAttribute('open', '');
  await details.locator('summary').click();
  const buttons = details.getByRole('button', { name: 'Copy code' });
  await expect(buttons).toHaveCount(3);
  const http = { type: 'http', url };
  const configs = [{ mcpServers: { kaushik: http } }, { mcpServers: { kaushik: { url } } }, { servers: { kaushik: http } }];
  for (const [i, config] of configs.entries()) {
    await buttons.nth(i).click();
    await expect(page.locator('.toast')).toHaveText('Copied code');
    expect(JSON.parse(await page.evaluate(() => window.copiedMcp))).toEqual(config);
  }
  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});
