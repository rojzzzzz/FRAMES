import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, must, project, repository } from './helpers';

const folders: string[] = [];
afterEach(async () => { await Promise.all(folders.splice(0).map(cleanup)); });

async function drive(scenario: string, env: Record<string, string> = {}) {
  const folder = await project('verify ');
  folders.push(folder);
  await writeFile(join(folder, 'scenario.mjs'), scenario);
  const run = spawnSync(process.execPath, [join(repository, 'scripts', 'verify-board.mjs'), join(folder, 'scenario.mjs')], { encoding: 'utf8', cwd: repository, timeout: 80_000, env: { ...process.env, ...env } });
  return { folder, code: run.status, stdout: run.stdout, stderr: run.stderr };
}
const boardFolder = (stdout: string) => must(/^BOARD (.+)$/m.exec(stdout)?.[1], 'the BOARD line').trim();

// Each case starts a host and a headless Edge.
describe('verify:board', { timeout: 90_000 }, () => {
  it('runs a scenario against a throwaway board, saves its screenshot, and removes the board', async () => {
    const { folder, code, stdout, stderr } = await drive(`import { fileURLToPath } from 'node:url';
    export default async ({ page, send, shot }) => {
      const geometry = { x: 100, y: 100, width: 240, height: 180, rotation: 0 }, style = { fill: '#f6e8a6', stroke: 'transparent', color: '#26382f' };
      const saved = await send({ type: 'create', object: { id: 'a', type: 'note', content: { text: 'Hello from the scenario' }, geometry, style } });
      const refused = await send({ type: 'nope' });
      await page.getByText('Hello from the scenario').first().waitFor();
      console.log('saved ' + saved.status + ', refused ' + refused.status);
      await shot(fileURLToPath(new URL('./shot.png', import.meta.url)));
    };`);
    expect(stderr).toBe('');
    expect(code).toBe(0);
    expect(stdout).toContain('saved 200, refused 400');
    expect(stdout).toContain('PASS');
    expect(readFileSync(join(folder, 'shot.png')).subarray(1, 4).toString()).toBe('PNG');
    expect(existsSync(boardFolder(stdout))).toBe(false);
  });

  it('fails with the reason, and still removes the board, when the scenario throws', async () => {
    const { code, stdout, stderr } = await drive(`export default async () => { throw new Error('the note is missing'); };`);
    expect(code).toBe(1);
    expect(stderr).toContain('the note is missing');
    expect(stdout).not.toContain('PASS');
    expect(existsSync(boardFolder(stdout))).toBe(false);
  });

  it('fails when the page throws, even if the scenario does not notice', async () => {
    const { code, stdout } = await drive(`export default async ({ page }) => {
      const thrown = page.waitForEvent('pageerror');
      await page.evaluate(() => { setTimeout(() => { throw new Error('broken canvas'); }); });
      await thrown;
    };`);
    expect(code).toBe(1);
    expect(stdout).toContain('PAGE ERROR broken canvas');
    expect(stdout).not.toContain('PASS');
  });

  it('still removes the board when closing the browser fails', async () => {
    const { code, stdout, stderr } = await drive(`export default async ({ page }) => {
      const browser = page.context().browser(), close = browser.close.bind(browser);
      browser.close = async () => { await close(); throw new Error('browser would not close'); };
    };`);
    expect(code).toBe(1);
    expect(stderr).toContain('browser would not close');
    expect(stdout).not.toContain('PASS');
    expect(existsSync(boardFolder(stdout))).toBe(false);
  });

  it('gives up on a scenario that never ends, and removes the board', async () => {
    const { code, stdout, stderr } = await drive('export default () => new Promise(() => {});', { FRAMES_VERIFY_TIMEOUT_MS: '500' });
    expect(code).toBe(1);
    expect(stderr).toContain('The scenario did not finish in 0.5 seconds.');
    expect(existsSync(boardFolder(stdout))).toBe(false);
  });
});
