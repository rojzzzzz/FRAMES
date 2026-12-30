import { expect, test } from './fixtures';
import { cleanup, project, startHost } from '../helpers';
import { node, saved } from './canvas';
import { guestPage, joinGuest, startSharedHost } from './shared-host';

test('each participant shows their own icon next to their name on objects and messages, also after restart', async ({ page: first, browser }) => {
  const folder = await project('Participant icons ');
  let host = await startSharedHost(folder);
  const second = await guestPage(browser);
  try {
    await first.goto(host.browserUrl);
    await first.getByRole('button', { name: 'Note', exact: true }).click();
    const id = (await first.locator('.react-flow__node.selected').getAttribute('data-id'))!;
    await node(first, id).click({ button: 'right' });
    await first.getByRole('menuitem', { name: 'Discuss' }).click();
    const panel = (page: typeof first) => page.getByRole('complementary', { name: 'Discussion' });
    const field = panel(first).getByRole('combobox', { name: 'Message' });
    await field.pressSequentially('Mine'); await field.press('Enter'); await saved(first);

    await joinGuest(second, host.publicUrl);
    await node(second, id).getByRole('button', { name: 'Discussion, 1 message' }).click();
    const reply = panel(second).getByRole('combobox', { name: 'Message' });
    await reply.pressSequentially('Yours'); await reply.press('Enter'); await saved(second);

    const icons = panel(second).locator('.discussion-message header .participant-icon');
    await expect(icons).toHaveCount(2);
    const [mine, yours] = [await icons.nth(0).getAttribute('data-icon'), await icons.nth(1).getAttribute('data-icon')];
    expect(mine).toMatch(/^stamps\//); expect(yours).toMatch(/^stamps\//); expect(mine).not.toBe(yours);
    const image = await icons.nth(0).evaluate(icon => /url\("?([^")]+)/.exec(getComputedStyle(icon).backgroundImage)?.[1]);
    const response = await second.request.get(new URL(image!, host.url).href);
    expect(response.headers()['content-type']).toContain('image/png');

    await node(second, id).click({ button: 'right' });
    await second.getByRole('menuitem', { name: 'Info' }).click();
    await expect(second.locator('.object-attribution .participant-icon')).toHaveAttribute('data-icon', mine!);
    await second.getByRole('menuitem', { name: 'Back', exact: true }).click();
    await second.keyboard.press('Escape');

    await host.stop();
    host = await startSharedHost(folder);
    await joinGuest(second, host.publicUrl);
    await node(second, id).getByRole('button', { name: 'Discussion, 2 messages' }).click();
    await expect(panel(second).locator('.discussion-message header .participant-icon').nth(1)).toHaveAttribute('data-icon', yours!);
  } finally {
    await second.close();
    await host.stop();
    await cleanup(folder);
  }
});
