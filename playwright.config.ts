import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: './tests/browser', globalSetup: './tests/global-setup.ts', fullyParallel: false, workers: 1, timeout: 60000,
  use: { viewport: { width: 1440, height: 1000 }, browserName: 'chromium', channel: 'msedge', screenshot: 'only-on-failure' }, reporter: 'list' });
