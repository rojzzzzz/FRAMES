import { expect, test } from './fixtures';
import { type Page } from '@playwright/test';
import { must, cleanup, project } from '../helpers';
import { board, node, saved } from './canvas';
import { joinGuest, guestContext, startSharedHost } from './shared-host';

const poll = Buffer.from(`<!doctype html><title>Poll</title>
<h1>Pick a name</h1><p>Run to vote.</p><main></main><p id="problem"></p>
<script>
  try { localStorage.setItem('visited', 'yes'); } catch { /* Personal storage is optional. */ }
  const names = ['Atlas', 'Beacon'], main = document.querySelector('main');
  main.innerHTML = names.map(name => '<button data-name="' + name + '">Vote ' + name + '</button><output id="' + name + '"></output>').join('') + '<output id="who"></output>';
  for (const button of main.querySelectorAll('button')) {
    button.onclick = () => shared.mine.set(button.dataset.name).then(() => { problem.textContent = ''; }, error => { problem.textContent = error.message; });
  }
  function draw() {
    const { owned } = shared.get();
    for (const name of names) document.getElementById(name).textContent = name + ': ' + Object.values(owned).filter(vote => vote === name).length;
    document.getElementById('who').textContent = shared.me ? 'You are ' + shared.me.name : 'Read only';
  }
  shared.onChange(draw);
  draw();
</script>`);

test('two sessions running the same poll see each other\'s votes live, and a guest who has not joined sees them but cannot vote', async ({ page, browser }) => {
  const folder = await project('Shared card ');
  const host = await startSharedHost(folder);
  const peer = await (await guestContext(browser)).newPage();
  const visitor = await (await guestContext(browser)).newPage();
  try {
    await Promise.all([page.goto(host.browserUrl), joinGuest(peer, host.publicUrl, 'Grace')]);
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await (await chooser).setFiles({ name: 'poll.html', mimeType: 'text/html', buffer: poll });
    await expect(page.getByText('poll.html', { exact: true })).toBeVisible();
    await saved(page);
    const { id } = must((await board(page, host.url)).objects[0], 'objects[0]');
    await visitor.goto(host.publicUrl);
    const running = async (target: Page) => {
      await node(target, id).getByRole('button', { name: 'Run', exact: true }).click();
      return node(target, id).frameLocator('iframe');
    };
    const [mine, theirs, guest] = [await running(page), await running(peer), await running(visitor)];
    await expect(mine.locator('#who')).toHaveText(/^You are /);
    await expect(theirs.locator('#who')).toHaveText('You are Grace');
    await expect(guest.locator('#who')).toHaveText('Read only');
    await mine.getByRole('button', { name: 'Vote Atlas' }).click();
    await expect(theirs.locator('#Atlas')).toHaveText('Atlas: 1');
    await expect(guest.locator('#Atlas')).toHaveText('Atlas: 1');
    await theirs.getByRole('button', { name: 'Vote Beacon' }).click();
    await expect(mine.locator('#Beacon')).toHaveText('Beacon: 1');
    await expect(guest.locator('#Beacon')).toHaveText('Beacon: 1');
    await theirs.getByRole('button', { name: 'Vote Atlas' }).click();
    await expect(mine.locator('#Atlas')).toHaveText('Atlas: 2');
    await expect(mine.locator('#Beacon')).toHaveText('Beacon: 0');
    await guest.getByRole('button', { name: 'Vote Beacon' }).click();
    await expect(guest.locator('#problem')).toHaveText('Join the board before making changes.');
    await expect(mine.locator('#Beacon')).toHaveText('Beacon: 0');
    await expect(guest.locator('#Atlas')).toHaveText('Atlas: 2');
    // A guest who has not joined has nothing to save for the card, and no error about it.
    await expect(visitor.getByText('Couldn’t save app state.')).toHaveCount(0);
    await node(visitor, id).getByRole('button', { name: 'Stop', exact: true }).click();
    await expect((await running(visitor)).locator('#who')).toHaveText('Read only');

    // A card's writes reach the host in the order the card made them, and a value that is not JSON is refused, not saved as nothing.
    await mine.locator('body').evaluate(async () => {
      const shared = (window as unknown as { shared: { mine: { set: (value: string) => Promise<void> } } }).shared;
      await Promise.all([shared.mine.set('Atlas'), shared.mine.set('Beacon'), shared.mine.set('Atlas'), shared.mine.set('Beacon')]);
    });
    await expect(theirs.locator('#Beacon')).toHaveText('Beacon: 1');
    await expect(theirs.locator('#Atlas')).toHaveText('Atlas: 1');
    expect(await mine.locator('body').evaluate(async () => {
      try { await (window as unknown as { shared: { set: (key: string, value: unknown) => Promise<void> } }).shared.set('k', () => 1); return 'saved'; } catch (error) { return (error as Error).message; }
    })).toBe('Shared values must be JSON.');

    // The same guest joins while running the card: it learns that without Stop and Run, and can vote.
    await visitor.evaluate(async () => {
      const { id } = await (await fetch('/api/me')).json();
      await fetch('/api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'join-' + id, commands: [{ type: 'rename', participantId: id, name: 'Visitor' }] }) });
    });
    await expect(guest.locator('#who')).toHaveText('You are Visitor');
    await guest.getByRole('button', { name: 'Vote Beacon' }).click();
    await expect(mine.locator('#Beacon')).toHaveText('Beacon: 2');
  } finally {
    await peer.context().close();
    await visitor.context().close();
    await host.stop();
    await cleanup(folder);
  }
});
