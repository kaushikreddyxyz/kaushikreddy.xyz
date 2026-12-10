import { defineConfig } from '@playwright/test';

const baseURL = process.env.SEARCH_TEST_URL || 'http://127.0.0.1:4329';

export default defineConfig({
  testDir: './tests',
  use: { baseURL },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium', channel: process.env.PLAYWRIGHT_CHROMIUM_CHANNEL } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
  webServer: process.env.SEARCH_TEST_URL ? undefined : {
    command: 'astro dev --config tests/astro.config.mjs --host 127.0.0.1 --port 4329',
    url: baseURL + '/search/',
  },
});
