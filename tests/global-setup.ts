import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Runs once before every Vitest and Playwright run: a throwaway user profile for everything the run starts, and no real browser.
 * Windows, macOS and Linux each read a different variable for "the user's folders", so all of them point at the same temporary folder.
 */
export default async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'frames-test-profile-'));
  const [home, appData, localAppData] = ['home', 'AppData/Roaming', 'AppData/Local'].map(name => join(root, name));
  await Promise.all([home, appData, localAppData].map(folder => mkdir(folder, { recursive: true })));
  Object.assign(process.env, {
    // Browser binaries are read-only; their profiles still live in Playwright's temporary folders.
    PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(process.env.LOCALAPPDATA ?? join(process.env.HOME ?? '', '.cache'), 'ms-playwright'),
    HOME: home, USERPROFILE: home, APPDATA: appData, LOCALAPPDATA: localAppData,
    XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local/share'), XDG_CACHE_HOME: join(home, '.cache'), XDG_STATE_HOME: join(home, '.local/state'),
    CODEX_HOME: join(home, '.codex'),
    FRAMES_OPEN_BROWSER: '0', FRAMES_TEST_PROFILE: root,
  });
  return async () => { await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); };
}
