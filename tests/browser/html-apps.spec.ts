import { expect, test } from './fixtures';
import { type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { must, cleanup, project, startHost  } from '../helpers';
import { board, menuItem, node, saved } from './canvas';
import { joinGuest, guestContext, guestPage, startSharedHost } from './shared-host';

async function upload(page: Page, name: string, buffer: Buffer) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await (await chooser).setFiles({ name, mimeType: 'text/html', buffer });
  await expect(page.getByText(name, { exact: true })).toBeVisible();
  await saved(page);
}

const counter = Buffer.from(`<!doctype html><title>Counter</title>
<style>button { color: rgb(20, 40, 60) }</style>
<h1>Counter preview</h1><main></main>
<script type="module">
  const main = document.querySelector('main');
  main.innerHTML = '<button>Count: ' + (localStorage.getItem('count') || '0') + '</button>';
  document.querySelector('button').onclick = e => {
    localStorage.setItem('count', Number(localStorage.getItem('count')) + 1);
    e.target.textContent = 'Count: ' + localStorage.getItem('count');
  };
</script>`);

test('collaborators run the same HTML card independently and restore their own state after reload and host restart', async ({ page, browser }) => {
  const folder = await project('HTML apps ');
  let host = await startSharedHost(folder);
  const peer = await (await guestContext(browser)).newPage();
  try {
    await Promise.all([page.goto(host.browserUrl), joinGuest(peer, host.publicUrl)]);
    await upload(page, 'counter.html', counter);
    const savedBoard = await board(page, host.url);
    const { id } = must(savedBoard.objects[0], 'savedBoard.objects[0]');
    const card = node(page, id), other = node(peer, id);
    const counterIn = (target: Page) => node(target, id).frameLocator('iframe').getByRole('button', { name: /^Count:/ });
    const run = async (target: Page) => {
      await node(target, id).getByRole('button', { name: 'Run', exact: true }).click();
      return counterIn(target);
    };
    await expect(card.frameLocator('iframe').getByText('Counter preview')).toBeVisible();
    await expect(counterIn(page)).toHaveCount(0);
    const mine = await run(page);
    await expect(mine).toHaveText('Count: 0');
    await expect(mine).toHaveCSS('color', 'rgb(20, 40, 60)');
    await mine.click();
    await expect(mine).toHaveText('Count: 1');
    await expect(counterIn(peer)).toHaveCount(0);
    await expect(await run(peer)).toHaveText('Count: 0');
    await counterIn(peer).click({ clickCount: 2 });
    await expect(counterIn(peer)).toHaveText('Count: 2');

    await card.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(counterIn(page)).toHaveCount(0);
    await expect(await run(page)).toHaveText('Count: 1');
    await page.reload();
    await expect(await run(page)).toHaveText('Count: 1');
    const originalUrl = host.url;
    await host.stop();
    host = await startSharedHost(folder);
    expect(host.url).not.toBe(originalUrl);
    await Promise.all([page.goto(host.browserUrl), joinGuest(peer, host.publicUrl)]);
    await expect(await run(page)).toHaveText('Count: 1');
    await expect(await run(peer)).toHaveText('Count: 2');
    expect(await board(page, host.url)).toEqual(savedBoard);
    await other.getByRole('button', { name: 'Stop', exact: true }).click();
    const download = peer.waitForEvent('download');
    await menuItem(peer, other.getByText('counter.html', { exact: true }), 'Download');
    expect(await readFile(await (await download).path())).toEqual(counter);

    await menuItem(page, card.getByText('counter.html', { exact: true }), 'Duplicate');
    await expect.poll(async () => (await board(page, host.url)).objects.length).toBe(2);
    const copy = (await board(page, host.url)).objects.find(object => object.id !== id)!;
    expect(copy.content.assetId).toBe(must(savedBoard.objects[0], 'savedBoard.objects[0]').content.assetId);
    await node(page, copy.id).getByRole('button', { name: 'Run', exact: true }).click();
    await expect(node(page, copy.id).frameLocator('iframe').getByRole('button', { name: 'Count: 0' })).toBeVisible();
  } finally {
    await peer.context().close();
    await host.stop();
    await cleanup(folder);
  }
});

test('a running app has an opaque origin and sends no requests from the document', async ({ page }) => {
  const folder = await project('Offline HTML apps '), host = await startHost(folder);
  const requests: string[] = [];
  const source = Buffer.from(`<!doctype html><h1>Offline app</h1>
    <button id="navigate">Open reference</button>
    <output></output>
    <script>
      const output = document.querySelector('output');
      try { parent.document.body; output.textContent = 'Board accessible'; }
      catch { output.textContent = 'Board isolated'; }
      fetch('${host.url}wb19-probe/fetch').catch(() => {});
      new Image().src = '${host.url}wb19-probe/image';
      document.getElementById('navigate').onclick = () => { location.href = '${host.url}wb19-probe/navigation'; };
    </script>`);
  try {
    await page.route('**/wb19-probe/**', route => {
      requests.push(route.request().url());
      return route.fulfill({ status: 204 });
    });
    await page.goto(host.browserUrl);
    await upload(page, 'offline.html', source);
    const { id } = must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]');
    const card = node(page, id), app = card.frameLocator('iframe');
    await card.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(app.getByText('Board isolated', { exact: true })).toBeVisible();
    // A blocked self-navigation can replace the app with the browser's error page.
    const navigation = page.waitForEvent('framenavigated', candidate => candidate.parentFrame() === page.mainFrame());
    await app.getByRole('button', { name: 'Open reference' }).click();
    await navigation;
    expect(requests).toEqual([]);
    expect(page.url()).toBe(host.url);
  } finally {
    await host.stop();
    await cleanup(folder);
  }
});

test('a browser without enforced Connection Allowlist only shows the availability message', async ({ page }) => {
  const folder = await project('Unsupported HTML apps '), host = await startHost(folder);
  try {
    await page.route('**/api/html-apps/**', async route => {
      const response = await route.fetch();
      const headers = response.headers();
      delete headers['connection-allowlist'];
      await route.fulfill({ response, headers });
    });
    await page.goto(host.browserUrl);
    await upload(page, 'counter.html', counter);
    const { id } = must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]');
    const card = node(page, id), app = card.frameLocator('iframe');
    await card.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(app.getByText(/open the board in an up-to-date browser/)).toBeVisible();
    await expect(app.getByText('Counter preview')).toHaveCount(0);
    await card.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(app.getByText('Counter preview')).toBeVisible();
  } finally {
    await host.stop();
    await cleanup(folder);
  }
});

test('reloading during a burst of app writes restores the latest state', async ({ page }) => {
  const folder = await project('Pending HTML app storage '), host = await startHost(folder);
  let resume!: () => void;
  const release = new Promise<void>(resolve => { resume = resolve; });
  try {
    await page.goto(host.browserUrl);
    await upload(page, 'counter.html', counter);
    const { id } = must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]');
    const card = node(page, id), app = card.frameLocator('iframe');
    await card.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(app.getByRole('button', { name: 'Count: 0' })).toBeVisible();
    await page.route('**/api/html-apps/**', async route => {
      await release;
      await route.continue().catch(() => { /* The page may already be closed when the held request is released. */ });
    }, { times: 1 });
    const firstWrite = page.waitForRequest(request => request.method() === 'PUT' && request.url().includes('/api/html-apps/'));
    await app.getByRole('button', { name: 'Count: 0' }).click({ clickCount: 2 });
    await expect(app.getByRole('button', { name: 'Count: 2' })).toBeVisible();
    await firstWrite;
    await page.reload();
    await card.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(app.getByRole('button', { name: 'Count: 2' })).toBeVisible();
    resume();
  } finally {
    resume();
    await host.stop();
    await cleanup(folder);
  }
});
