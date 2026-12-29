import { userInfo } from 'node:os';
import { defineConfig } from '@playwright/test';

// Edge's Windows known-folder lookup fails with the test worker's fabricated USERPROFILE.
// Restore it only for the browser child. Playwright still uses a fresh --user-data-dir.
const edgeEnv = process.platform === 'win32' && process.env['FRAMES_TEST_PROFILE']
  ? { ...process.env, USERPROFILE: userInfo().homedir }
  : undefined;

export default defineConfig({ testDir: './tests/browser', globalSetup: './tests/global-setup.ts', fullyParallel: false, workers: 1, timeout: 60000,
  use: { viewport: { width: 1440, height: 1000 }, browserName: 'chromium', channel: 'msedge', screenshot: 'only-on-failure',
    ...(edgeEnv ? { launchOptions: { env: edgeEnv } } : {}) }, reporter: 'list' });
