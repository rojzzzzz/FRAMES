import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cleanup, project, startHost } from '../helpers';
import { board, node } from './canvas';

test('undoes saved diagram changes once and shows the later edit it preserved', async ({ page, browser }) => {
  const folder = await project('Task undo ');
  let host = await startHost(folder);
  const other = await browser.newPage();
  try {
    const secret = (await readFile(join(folder, '.frames', 'agent-secret'), 'utf8')).trim();
    async function agent(requestId: string, tool: string, args: object) {
      const response = await fetch(host.url + 'api/agent/call', {
        method: 'POST', headers: { Authorization: `Bearer ${secret}`, 'X-Frames-Agent': 'Planner' },
        body: JSON.stringify({ requestId, tool, arguments: args }),
      });
      expect(response.ok, await response.clone().text()).toBe(true);
      return await response.json();
    }
    const seed = await agent('seed', 'add_objects', { basedOn: 0, objects: [{ ref: 'note', type: 'note', text: 'Original', x: 50, y: 50 }] });
    const note = seed.created.note;
    await agent('task-note', 'update_objects', { basedOn: seed.revision, taskId: 'layout', objects: [{ id: note, text: 'Agent text', x: 150 }] });
    const diagram = await agent('task-diagram', 'add_objects', {
      basedOn: seed.revision + 1, taskId: 'layout', objects: [
        { ref: 'group', type: 'group', x: 400, y: 60, width: 600, height: 400 },
        { ref: 'first', type: 'shape', parent: 'group', text: 'First', x: 50, y: 60 },
        { ref: 'second', type: 'shape', parent: 'group', text: 'Second', x: 300, y: 60 },
      ], connectors: [{ from: 'first', to: 'second' }],
    });
    const change = await fetch(host.url + 'api/commands', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'human-edit', commands: [{ type: 'set', objectId: note, field: 'text', expected: seed.revision + 1, incarnation: seed.revision, value: 'Human text' }] }),
    });
    expect(change.ok).toBe(true);
    await host.stop();
    host = await startHost(folder);
    await Promise.all([page.goto(host.url), other.goto(host.url)]);
    await page.getByRole('button', { name: 'Agent tasks' }).click();
    const tasks = page.getByRole('complementary', { name: 'Agent tasks' });
    await tasks.getByRole('button', { name: 'Undo board changes' }).click();
    await expect(tasks.getByText('Partially undone')).toBeVisible();
    await expect(tasks.getByText('Human text · Text')).toBeVisible();
    for (const client of [page, other]) {
      await expect(node(client, diagram.created.group)).toHaveCount(0);
      await expect(node(client, note)).toContainText('Human text');
    }
    const result = await board(page, host.url);
    expect(result.objects.find((item: { id: string }) => item.id === note)?.geometry.x).toBe(50);
    expect(result.connections).toEqual([]);
    await page.reload();
    await page.getByRole('button', { name: 'Agent tasks' }).click();
    await expect(tasks.getByText('Partially undone')).toBeVisible();
    await expect(tasks.getByRole('button', { name: 'Undo board changes' })).toHaveCount(0);
  } finally {
    await other.close();
    await host.stop();
    await cleanup(folder);
  }
});


test('undoing overlapping agent tasks preserves a restored object and rejects late writes for the undone task', async ({ page }) => {
  const folder = await project('Overlapping task undo ');
  const host = await startHost(folder);
  try {
    const secret = (await readFile(join(folder, '.frames', 'agent-secret'), 'utf8')).trim();
    function call(requestId: string, tool: string, args: object) {
      return fetch(host.url + 'api/agent/call', {
        method: 'POST', headers: { Authorization: `Bearer ${secret}`, 'X-Frames-Agent': 'Planner' },
        body: JSON.stringify({ requestId, tool, arguments: args }),
      });
    }
    const create = await call('create', 'add_objects', { basedOn: 0, taskId: 'create-task', objects: [{ ref: 'note', type: 'note', text: 'First draft', x: 100, y: 100 }] });
    expect(create.ok).toBe(true);
    const created = await create.json();
    const args = { basedOn: created.revision, taskId: 'delete-task', objects: [], remove: [created.created.note] };
    const remove = await call('remove', 'update_objects', args);
    expect(remove.ok, await remove.clone().text()).toBe(true);
    const removed = await remove.json();
    await page.goto(host.url);
    await page.getByRole('button', { name: 'Agent tasks' }).click();
    const tasks = page.getByRole('complementary', { name: 'Agent tasks' });
    const deletion = tasks.getByRole('article').filter({ hasText: 'delete-task' });
    await deletion.getByRole('button', { name: 'Undo board changes' }).click();
    await expect(deletion.getByText('Board changes undone')).toBeVisible();
    await expect(node(page, created.created.note)).toContainText('First draft');
    const creation = tasks.getByRole('article').filter({ hasText: 'create-task' });
    await creation.getByRole('button', { name: 'Undo board changes' }).click();
    await expect(creation.getByText('Partially undone')).toBeVisible();
    await expect(node(page, created.created.note)).toContainText('First draft');
    expect(await (await call('remove', 'update_objects', args)).json()).toEqual(removed);
    const late = await call('late', 'update_objects', { ...args, basedOn: removed.revision + 2 });
    expect(late.status).toBe(409);
    expect(await late.json()).toMatchObject({ error: { code: 'task_undone' } });
  } finally {
    await host.stop();
    await cleanup(folder);
  }
});
