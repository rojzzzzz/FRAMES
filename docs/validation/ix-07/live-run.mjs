// Live check for IX-07: three real browser processes run the same poll card from one running host. The host's browser and a joined
// guest vote and see each other's votes without reloading; a guest who has not joined sees both votes and cannot vote.
// Usage (from the repository root, after `npm run build`): node docs/validation/ix-07/live-run.mjs
// Needs Playwright's Chromium (set PLAYWRIGHT_BROWSERS_PATH if it is not in the default cache). Uses a scratch project folder and
// port 38417; a Share link is stood in for by `localhost` with the forwarding headers the Funnel proxy adds.
// Writes live-result.json next to this file, and screenshots to a %TEMP% folder it prints.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..', '..', '..');
const { launch } = await import(pathToFileURL(join(root, 'dist', 'server', 'host.js')).href);

const poll = `<!doctype html><meta charset="utf-8"><title>Poll</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; padding: 24px; font: 14px/20px "Segoe UI", sans-serif; color: light-dark(#16171A, #F4F3F7); background: light-dark(#FFFFFF, #22242B); }
  main { display: grid; gap: 12px; }
  h1 { margin: 0; font-size: 20px; }
  .option { display: grid; grid-template-columns: 1fr auto; gap: 8px; align-items: center; }
  button { min-height: 44px; padding: 8px 16px; border: 1px solid #0A0A0A; border-radius: 6px; background: #88F4B3; color: #0A0A0A; font: inherit; }
  output { font: 20px/24px Consolas, monospace; }
  #who { color: light-dark(#5233AA, #C4B5FF); }
  #problem { color: #C0392B; min-height: 20px; }
</style>
<main>
  <h1>Pick a name for the project</h1>
  <div class="option"><button data-name="Atlas">Vote Atlas</button><output id="Atlas">Atlas: 0</output></div>
  <div class="option"><button data-name="Beacon">Vote Beacon</button><output id="Beacon">Beacon: 0</output></div>
  <div id="who"></div><div id="problem" role="alert"></div>
</main>
<script>
  const names = ['Atlas', 'Beacon'];
  for (const button of document.querySelectorAll('button')) {
    button.onclick = () => shared.mine.set(button.dataset.name).then(() => { problem.textContent = ''; }, error => { problem.textContent = error.message; });
  }
  function draw() {
    const { owned } = shared.get();
    for (const name of names) document.getElementById(name).textContent = name + ': ' + Object.values(owned).filter(vote => vote === name).length;
    document.getElementById('who').textContent = shared.me ? 'You are ' + shared.me.name : 'Read only: join the board to vote';
  }
  shared.onChange(draw);
  draw();
</script>`;

const folder = await mkdtemp(join(tmpdir(), 'frames-ix07-'));
const shots = await mkdtemp(join(tmpdir(), 'frames-ix07-shots-'));
console.log('Screenshots:', shots);
await writeFile(join(folder, 'README.txt'), 'scratch project for the IX-07 live run');
const host = await launch(folder, { port: 38417, noOpen: true, share: true, funnel: async (local, sharing) => {
  sharing.publicOrigin = new URL(local.replace('127.0.0.1', 'localhost')).origin;
  return { publicUrl: sharing.publicOrigin + '/', closed: new Promise(() => {}), stop: async () => {} };
} });
const result = { task: 'IX-07', date: new Date().toISOString(), hostUrl: host.url, checks: [] };
const check = (name, passed) => { result.checks.push({ name, passed }); console.log(passed ? 'ok  ' : 'FAIL', name); if (!passed) process.exitCode = 1; };
const browsers = [await chromium.launch(), await chromium.launch(), await chromium.launch()];
const view = { width: 900, height: 700 };
try {
  const page = await browsers[0].newPage({ viewport: view });
  const guestHeaders = { 'X-Forwarded-For': '203.0.113.7' };
  const peer = await (await browsers[1].newContext({ viewport: view, extraHTTPHeaders: guestHeaders })).newPage();
  const visitor = await (await browsers[2].newContext({ viewport: view, extraHTTPHeaders: guestHeaders })).newPage();
  await page.goto(host.url);
  // The joined guest names themselves the way the join menu does, from a frame so the board page stays unjoined-looking until reload.
  await peer.goto(host.publicUrl);
  await peer.evaluate(async () => {
    const { id } = await (await fetch('/api/me')).json();
    await fetch('/api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'join-' + id, commands: [{ type: 'rename', participantId: id, name: 'Grace' }] }) });
  });
  await peer.reload();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await (await chooser).setFiles({ name: 'poll.html', mimeType: 'text/html', buffer: Buffer.from(poll) });
  await page.getByText('poll.html', { exact: true }).waitFor();
  let board;
  while (!(board = await (await fetch(host.url + 'api/board')).json()).objects.length) await new Promise(resolve => setTimeout(resolve, 200));
  const id = board.objects[0].id;
  await visitor.goto(host.publicUrl);
  // The join menu is modal and cannot be dismissed, so a guest who has not joined cannot reach a card from the page itself. Closing it
  // here, from the page, stands in for a guest who opens the card's address without having joined; the host still sees no participant.
  await visitor.getByRole('dialog', { name: 'Join board' }).evaluate(dialog => dialog.close());
  const run = async target => {
    const card = target.locator(`[data-id="${id}"]`);
    await card.getByRole('button', { name: 'Run', exact: true }).click();
    return card.frameLocator('iframe');
  };
  const [mine, theirs, guest] = [await run(page), await run(peer), await run(visitor)];
  const text = async (frame, selector) => (await frame.locator(selector).textContent({ timeout: 8000 })) ?? '';
  const until = async (frame, selector, expected) => frame.locator(selector).filter({ hasText: expected }).waitFor({ timeout: 8000 }).then(() => true, () => false);
  check('the host runs the card as a participant', (await text(mine, '#who')).startsWith('You are '));
  check('the joined guest runs it as Grace', await text(theirs, '#who') === 'You are Grace');
  check('the guest who has not joined runs it read-only', (await text(guest, '#who')).startsWith('Read only'));
  await mine.getByRole('button', { name: 'Vote Atlas' }).click();
  check('the joined guest sees the host\'s vote without reloading', await until(theirs, '#Atlas', 'Atlas: 1'));
  check('the unjoined guest sees the host\'s vote without reloading', await until(guest, '#Atlas', 'Atlas: 1'));
  await theirs.getByRole('button', { name: 'Vote Beacon' }).click();
  check('the host sees the joined guest\'s vote without reloading', await until(mine, '#Beacon', 'Beacon: 1'));
  check('the unjoined guest sees the second vote', await until(guest, '#Beacon', 'Beacon: 1'));
  await guest.getByRole('button', { name: 'Vote Beacon' }).click();
  check('the unjoined guest\'s vote is refused with a reason', await until(guest, '#problem', 'Join the board before making changes.'));
  await new Promise(resolve => setTimeout(resolve, 1500));
  check('the refused vote changed nothing for anyone', await text(mine, '#Beacon') === 'Beacon: 1' && await text(theirs, '#Atlas') === 'Atlas: 1');
  await page.screenshot({ path: join(shots, 'host.png') });
  await peer.screenshot({ path: join(shots, 'joined-guest.png') });
  await visitor.screenshot({ path: join(shots, 'unjoined-guest.png') });
  const board2 = await (await fetch(host.url + 'api/board')).json();
  check('votes added no board history', board2.revision === board.revision);
} finally {
  await writeFile(join(here, 'live-result.json'), JSON.stringify(result, null, 2) + '\n');
  for (const browser of browsers) await browser.close();
  await host.stop();
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
