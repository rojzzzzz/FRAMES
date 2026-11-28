import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests/browser', fullyParallel: false, workers: 1,
  use: { baseURL: 'http://127.0.0.1:5183', viewport: { width: 1440, height: 1000 },
    browserName: 'chromium', channel: 'msedge', screenshot: 'only-on-failure' },
  webServer: [
    { command: 'npm run preview -- --port 5183', url: 'http://127.0.0.1:5183', reuseExistingServer: false },
    { command: 'node server/index.ts', url: 'http://127.0.0.1:5184/api/state', env: { FRAMES_PROOF_PORT: '5184' }, reuseExistingServer: false }
  ],
  reporter: 'list'
});
