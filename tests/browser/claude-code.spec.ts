import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from './fixtures';
import { must, cleanup, object, enableAgents, project, startHost  } from '../helpers';
import { node } from './canvas';

test('Claude Code delivers fixed requests to the board with native permissions', async ({ page }) => {
  test.skip(process.env['FRAMES_LIVE_CLAUDE'] !== '1', 'Requires the host Claude Code login.');
  test.setTimeout(360_000);
  const folder = await project('Claude smoke ');
  const fixture = join(folder, 'frames-claude-smoke.md');
  const settings = join(folder, '.claude', 'settings.json');
  const cases = [
    { label: 'Discuss the fixture', scenario: 'discussion' },
    { label: 'Recall the previous reply', scenario: 'resume' },
    { label: 'Create the fixture file', scenario: 'write' },
    { label: 'Try the denied write', scenario: 'write' },
  ];
  let host: Awaited<ReturnType<typeof startHost>> | undefined;
  try {
    await mkdir(join(folder, '.claude'));
    await writeFile(settings, JSON.stringify({ permissions: { defaultMode: 'acceptEdits' } }));
    await enableAgents(folder, 'claude-code');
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
    await page.goto(host.browserUrl);
    await node(page, 'origin').getByRole('button', { name: 'Discussion, 4 messages' }).click();
    const panel = page.getByRole('complementary', { name: 'Discussion' });
    const dispatch = async (index: number) => {
      const response = await fetch(host!.url + 'api/agent/tasks', {
        method: 'POST', headers: { ...host!.headers, Authorization: 'Bearer ' + secret, 'X-Frames-Agent': 'Claude Code' },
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
    await expect(await dispatch(2)).toContainText('Completed', { timeout: 125_000 });
    expect((await readFile(fixture, 'utf8')).trim()).toBe('# FRAMES Claude Code smoke');

    await unlink(fixture);
    await writeFile(settings, JSON.stringify({ permissions: { ask: ['Write'] } }));
    await expect(await dispatch(3)).toContainText('Claude Code denied a tool request.', { timeout: 125_000 });
    await expect(readFile(fixture)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await host?.stop();
    await cleanup(folder);
  }
});
