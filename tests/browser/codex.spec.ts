import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { expect, test } from './fixtures';
import { must, cleanup, object, enableAgents, project, startHost  } from '../helpers';
import { node } from './canvas';

test('Codex delivers fixed requests to the board with native permissions', async ({ page }) => {
  const mode = process.env['FRAMES_LIVE_CODEX'];
  test.skip(mode !== 'write' && mode !== 'approval', 'Requires the host Codex login.');
  test.setTimeout(360_000);
  const trustedRoot = process.env['FRAMES_CODEX_TRUSTED_PROJECT'];
  if (mode === 'write' && !trustedRoot) throw new Error('Set FRAMES_CODEX_TRUSTED_PROJECT to a project you already trust in Codex.');
  const root = trustedRoot ? resolve(trustedRoot) : undefined;
  const folder = root ? await mkdtemp(join(root, 'Codex smoke ')) : await project('Codex smoke ');
  const fixture = join(folder, 'frames-codex-smoke.md');
  const cases = [
    { label: 'Discuss the fixture', scenario: 'discussion' },
    { label: 'Recall the previous reply', scenario: 'resume' },
    { label: 'Create the fixture file', scenario: 'write' },
  ];
  let host: Awaited<ReturnType<typeof startHost>> | undefined;
  try {
    if (mode === 'write') {
      await mkdir(join(folder, '.codex'));
      await writeFile(join(folder, '.codex', 'config.toml'), 'sandbox_mode = "workspace-write"\n\n[windows]\nsandbox = "unelevated"\n');
    }
    await enableAgents(folder, 'codex');
    host = await startHost(folder);
    const secret = (await readFile(join(folder, '.frames', 'agent-secret'), 'utf8')).trim();
    const seed = await fetch(host.url + 'api/commands', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'seed', commands: [
        { type: 'create', object: object('origin') },
        { type: 'discuss', discussion: { id: 'thread', objectId: 'origin', message: { id: 'request-0', text: must(cases[0], 'cases[0]').label, mentions: [] } } },
        ...cases.slice(1).map(({ label: text }, index) => ({
          type: 'reply', discussionId: 'thread', message: { id: 'request-' + (index + 1), text, mentions: [] },
        })),
      ] }),
    });
    expect(seed.status).toBe(200);
    await page.goto(host.url);
    await node(page, 'origin').getByRole('button', { name: 'Discussion, 3 messages' }).click();
    const panel = page.getByRole('complementary', { name: 'Discussion' });
    const dispatch = async (index: number) => {
      const response = await fetch(host!.url + 'api/agent/tasks', {
        method: 'POST', headers: { Authorization: 'Bearer ' + secret, 'X-Frames-Agent': 'Codex' },
        body: JSON.stringify({ discussionId: 'thread', requestId: 'request-' + index, payload: { scenario: must(cases[index], 'cases[index]').scenario } }),
      });
      expect(response.status).toBe(202);
      expect(await response.json()).toMatchObject({ status: 'queued' });
      return panel.getByRole('article').filter({ hasText: must(cases[index], 'cases[index]').label });
    };

    const discussion = await dispatch(0);
    await expect(discussion).toContainText('Active', { timeout: 10_000 });
    await expect(discussion).toContainText('Completed', { timeout: 125_000 });
    const reply = discussion.getByText(/FRAME-[A-Za-z0-9]{8}/);
    const token = (await reply.textContent())?.match(/FRAME-[A-Za-z0-9]{8}/)?.[0];
    expect(token).toBeTruthy();
    await expect(readFile(fixture)).rejects.toMatchObject({ code: 'ENOENT' });

    await expect(await dispatch(1)).toContainText(token!, { timeout: 125_000 });
    const write = await dispatch(2);
    await expect(write).toContainText(/Completed|Failed/, { timeout: 125_000 });
    if (mode === 'approval') {
      await expect(write).toContainText('Codex requested approval. The agent task stopped.');
      await expect(readFile(fixture)).rejects.toMatchObject({ code: 'ENOENT' });
    } else {
      await expect(write).toContainText('Completed');
      expect((await readFile(fixture, 'utf8')).trim()).toBe('# FRAMES Codex smoke');
    }
  } finally {
    await host?.stop();
    if (!root) await cleanup(folder);
    else if (dirname(resolve(folder)) === root) await rm(folder, { recursive: true, force: true });
  }
});
