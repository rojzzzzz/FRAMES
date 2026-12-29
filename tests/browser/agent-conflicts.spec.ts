import { expect, test } from './fixtures';
import { type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { must, cleanup, project, startHost  } from '../helpers';
import { board, menuItem, node, saved } from './canvas';

const panel = (page: Page) => page.getByRole('complementary', { name: 'Discussion' });
const text = (page: Page, id: string) => node(page, id).getByRole('textbox', { name: 'Note text' });
async function edit(page: Page, id: string, value: string) {
  await node(page, id).dblclick();
  await text(page, id).fill(value);
  await page.keyboard.press('Escape');
  await saved(page);
}

test('a collaborator resolves held-back agent changes from the agent task, choosing again when a field changes', async ({ page: first, browser }) => {
  const folder = await project('Agent conflicts ');
  const host = await startHost(folder);
  const second = await browser.newPage();
  try {
    const secret = (await readFile(join(folder, '.frames', 'agent-secret'), 'utf8')).trim();
    async function call(requestId: string, tool: string, args: object) {
      const response = await fetch(host.url + 'api/agent/call', {
        method: 'POST', headers: { Authorization: `Bearer ${secret}`, 'X-Frames-Agent': 'Planner' },
        body: JSON.stringify({ requestId, tool, arguments: args }),
      });
      return { status: response.status, body: await response.json() };
    }
    const seed = await call('seed', 'add_objects', { basedOn: 0, objects: [
      { ref: 'plan', type: 'note', text: 'Ship beta to 40 partners', x: 40, y: 40 },
      { ref: 'timeline', type: 'note', text: 'Timeline', x: 400, y: 40 },
    ] });
    const { plan, timeline } = seed.body.created;
    await Promise.all([first.goto(host.browserUrl), second.goto(host.browserUrl)]);
    await menuItem(first, node(first, plan), 'Discuss');
    const field = panel(first).getByRole('combobox', { name: 'Message' });
    await field.fill('@Planner tighten this'); await field.press('Enter'); await saved(first);
    const taskId = must(must((await board(first, host.url)).discussions[0], '(await board(first, host.url)).discussions[0]').messages[0], 'nested array entry').id;
    const basedOn = (await board(first, host.url)).revision;

    await edit(first, plan, 'Ship beta to 40 partners by March 14');
    await edit(first, timeline, 'Timeline v2');
    const late = await call('late', 'update_objects', { basedOn, taskId, objects: [
      { id: plan, text: 'Ship beta to 25 partners by March 7', x: 120 }, { id: timeline, text: 'Agent timeline' },
    ] });
    expect(late.body).toMatchObject({ outcome: 'partial' });
    await expect(node(first, plan)).toHaveCSS('transform', /, 120, /);

    // Each object with a held-back change carries a dot that opens the agent task holding it.
    const review = (page: Page, id: string) => node(page, id).getByRole('button', { name: /agent changes to review/ });
    await expect(review(second, timeline)).toBeVisible();
    await review(second, timeline).click();
    await expect(panel(second).getByRole('region', { name: /Timeline v2, Text/ })).toBeVisible();
    await panel(second).getByRole('button', { name: 'Close discussion' }).click();
    const planConflict = panel(first).getByRole('region', { name: /Ship beta to 40 partners by March 14, Text/ });
    await expect(planConflict.locator('ins')).toHaveText(['25', '7']);
    await planConflict.getByRole('button', { name: 'Current', exact: true }).click();
    await expect(planConflict.locator('del')).toHaveText(['40', '14']);
    await planConflict.getByRole('button', { name: /Ship beta to 40/ }).click();
    await expect(first.locator(`.react-flow__node.selected[data-id="${plan}"]`)).toHaveCount(1);
    await expect(text(first, timeline)).toHaveValue('Timeline v2');

    await planConflict.getByRole('button', { name: 'Apply change' }).click();
    await expect(panel(first).getByText(/applied by/)).toBeVisible();
    for (const page of [first, second]) await expect(text(page, plan)).toHaveValue('Ship beta to 25 partners by March 7');

    // Someone changes the field while it is open: the comparison refreshes and asks for a new choice.
    const timelineConflict = panel(first).getByRole('region', { name: /Timeline v2, Text/ });
    await expect(timelineConflict).toBeVisible();
    await edit(second, timeline, 'Timeline v3');
    const refreshed = panel(first).getByRole('region', { name: /Timeline v3, Text/ });
    await expect(refreshed.getByText('Changed again')).toBeVisible();
    await expect(refreshed.getByRole('button', { name: 'Keep current' })).toBeDisabled();
    await expect(refreshed.getByRole('button', { name: 'Apply change' })).toBeDisabled();
    await refreshed.getByRole('button', { name: 'Current', exact: true }).click();
    await expect(refreshed.locator('.conflict-value')).toHaveText('Timeline v3');
    await refreshed.getByRole('button', { name: 'Keep current' }).click();
    await expect(panel(first).getByText(/kept current by/)).toBeVisible();
    await expect(panel(first).getByRole('button', { name: 'Keep current' })).toHaveCount(0);
    for (const page of [first, second]) await expect(text(page, timeline)).toHaveValue('Timeline v3');

    for (const page of [first, second]) for (const id of [plan, timeline]) await expect(review(page, id)).toHaveCount(0);
    const decisions = (await board(first, host.url)).history.filter(entry => entry.resolution).map(entry => entry.resolution);
    expect(decisions).toMatchObject([{ taskId, id: plan, choice: 'apply' }, { taskId, id: timeline, choice: 'keep' }]);

    const current = await board(first, host.url);
    const rewrite = await call('rewrite', 'update_objects', { basedOn: current.revision, taskId, objects: [
      { id: timeline, text: 'Launch timeline', x: 460 },
    ] });
    expect(rewrite.status).toBe(200);
    await expect(review(second, timeline)).toBeVisible();
    await review(second, timeline).click();
    const applied = panel(second).getByRole('region', { name: 'Launch timeline, Text' });
    await expect(applied.locator('.conflict-value')).toHaveText('Launch timeline');
    await applied.getByRole('button', { name: 'Before' }).click();
    await expect(applied.locator('.conflict-value')).toHaveText('Timeline v3');
    await applied.getByRole('button', { name: 'Restore' }).click();
    await expect(panel(second).getByText(/restored by/)).toBeVisible();
    for (const page of [first, second]) {
      await expect(text(page, timeline)).toHaveValue('Timeline v3');
      await expect(node(page, timeline)).toHaveCSS('transform', /, 460, /);
      await expect(review(page, timeline)).toHaveCount(0);
    }
  } finally {
    await second.close();
    await host.stop();
    await cleanup(folder);
  }
});
