import { expect, test } from '@playwright/test';

test('deliberate failure for the CI trace upload', async ({ page }) => {
  await page.setContent('<title>Trace probe</title>');
  await expect(page).toHaveTitle('An intentionally different title', { timeout: 1_000 });
});
