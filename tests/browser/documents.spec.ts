import { expect, test } from './fixtures';
import { type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { must, cleanup, project, startHost  } from '../helpers';
import { board, menuItem, moveTo, node, resizeTo, saved } from './canvas';

// Bytes that line-ending or text conversion would change.
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0xf0, 0x1f, 0x00, 0x05, 0x00, 0x01, 0xff, 0x89, 0x99, 0x3d, 0x1d, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
const research = Buffer.from([
  '# Battery research', '', 'Lithium cells lose capacity in heat [1].[^lab]', '', '## Results', '',
  '![Capacity chart](figures/chart.png)', '', '| Cell | Cycles |', '| --- | ---: |', '| A | 800 |', '',
  '<script>window.ran = true</script>', '', '[1]: https://example.org/battery-study', '[^lab]: Measured in our lab, café 25 °C.', '',
].join('\r\n'), 'utf8');

test('a Markdown document dropped with its image is read and downloaded byte for byte in a second browser, and survives a restart', async ({ page, browser }) => {
  const folder = await project('Documents café '); let host = await startHost(folder);
  const other = await (await browser.newContext({ acceptDownloads: true })).newPage(), errors: string[] = [];
  for (const p of [page, other]) p.on('pageerror', e => errors.push(e.message));
  try {
    await Promise.all([page.goto(host.browserUrl), other.goto(host.browserUrl)]); await Promise.all([saved(page), saved(other)]);
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await (await chooser).setFiles([
      { name: 'battery.md', mimeType: '', buffer: research },
      { name: 'chart.png', mimeType: 'image/png', buffer: png },
    ]);
    const id = (await page.locator('.react-flow__node.selected').getAttribute('data-id'))!;
    await saved(page);
    const added = await board(page, host.url), documentObject = added.objects.find(o => o.id === id)!;
    expect(added.objects.map(o => o.type)).toEqual(['document']);
    const sourceAsset = must(added.assets[documentObject.content.assetId as string], 'added.assets[documentObject.content.assetId as string]'), images = documentObject.content.images as Record<string, string>;
    expect(sourceAsset).toMatchObject({ mediaType: 'text/markdown', name: 'battery.md' });
    expect(Object.keys(images)).toEqual(['figures/chart.png']);
    expect(await readFile(`${folder}/.frames/${sourceAsset.path}`)).toEqual(research);

    const doc = node(other, id);
    await expect(doc.getByRole('heading', { level: 1 })).toHaveText('Battery research');
    await expect(doc.getByRole('heading', { level: 2 })).toHaveText('Results');
    await expect(doc.getByRole('link', { name: '1' })).toHaveAttribute('href', 'https://example.org/battery-study');
    await expect(doc.getByRole('listitem')).toHaveText('Measured in our lab, café 25 °C.');
    await expect(doc.getByRole('cell', { name: '800' })).toBeVisible();
    await expect(doc.getByText('<script>window.ran = true</script>')).toBeVisible();
    expect(await other.evaluate(() => (window as { ran?: boolean }).ran)).toBeUndefined();
    const chart = doc.getByRole('img', { name: 'Capacity chart' });
    await expect(chart).toHaveJSProperty('complete', true);
    const chartFile = await other.request.get(new URL(`${await chart.getAttribute('src')}?download`, host.url).href);
    expect(chartFile.headers()['content-disposition']).toContain('filename="chart.png"');
    expect(Buffer.from(await chartFile.body())).toEqual(png);

    const download = other.waitForEvent('download');
    await menuItem(other, doc, 'Download');
    const file = await download;
    expect(file.suggestedFilename()).toBe('battery.md');
    expect(await readFile(await file.path())).toEqual(research);

    await resizeTo(page, host.url, id, 520, 640);
    await host.stop(); host = await startHost(folder);
    await page.goto(host.browserUrl); await saved(page);
    const reopened = (await board(page, host.url)).objects.find(o => o.id === id)!;
    expect(reopened).toMatchObject({ type: 'document', content: documentObject.content, geometry: { width: 520, height: 640 } });
    await expect(node(page, id).getByRole('heading', { level: 1 })).toHaveText('Battery research');
    expect(errors).toEqual([]);
  } finally { await other.context().close(); await host.stop(); await cleanup(folder); }
});

test('a collaborator can edit Markdown in place and the new version survives a restart', async ({ page, browser }) => {
  const folder = await project('Markdown edits '); let host = await startHost(folder);
  const other = await (await browser.newContext()).newPage();
  const original = '# Original\n', updated = '# Revised\n\nA **new** paragraph.\n';
  try {
    await Promise.all([page.goto(host.browserUrl), other.goto(host.browserUrl)]);
    await addMarkdown(page, original);
    const before = must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]');
    const doc = node(other, before.id);
    await doc.getByRole('heading', { name: 'Original' }).dblclick();
    const input = doc.getByRole('textbox', { name: 'Markdown source' });
    await expect(input).toHaveValue(original);
    await input.fill(updated);
    await input.press('Escape');
    await expect(input).toHaveCount(0);
    await expect(doc.getByRole('heading', { name: 'Revised' })).toBeVisible();
    await expect(node(page, before.id).getByRole('heading', { name: 'Revised' })).toBeVisible();

    const download = other.waitForEvent('download');
    await menuItem(other, doc, 'Download');
    const file = await download;
    expect(file.suggestedFilename()).toBe('research.md');
    expect(await readFile(await file.path(), 'utf8')).toBe(updated);

    await host.stop(); host = await startHost(folder);
    await other.goto(host.browserUrl);
    await expect(doc.getByRole('heading', { name: 'Revised' })).toBeVisible();
    const after = await board(other, host.url), edited = must(after.objects[0], 'after.objects[0]');
    const { id: editorId } = await (await other.request.get(host.url + 'api/me', { headers: host.headers })).json();
    expect(edited).toMatchObject({ id: before.id, incarnation: before.incarnation, provenance: { updatedBy: editorId } });
    expect(after.history.at(-1)).toMatchObject({ actorId: editorId, effects: expect.arrayContaining([
      expect.objectContaining({ objectId: before.id, before: { exists: true, value: before.content.assetId }, after: { exists: true, value: edited.content.assetId } }),
    ]) });
    expect(await (await other.request.get(host.url + 'api/assets/' + before.content.assetId)).text()).toBe(original);
  } finally { await other.context().close(); await host.stop(); await cleanup(folder); }
});

async function addMarkdown(page: Page, source: string) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await (await chooser).setFiles({ name: 'research.md', mimeType: 'text/markdown', buffer: Buffer.from(source) });
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(1);
  await saved(page);
}

test('clicking away saves an empty Markdown document', async ({ page, browser }) => {
  const folder = await project('Empty Markdown '), host = await startHost(folder);
  const other = await (await browser.newContext()).newPage();
  try {
    await Promise.all([page.goto(host.browserUrl), other.goto(host.browserUrl)]);
    await addMarkdown(page, '# Original\n');
    const { id } = must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]');
    const doc = node(page, id), otherDoc = node(other, id);
    await expect(otherDoc.getByRole('heading', { name: 'Original' })).toBeVisible();
    await doc.getByRole('heading', { name: 'Original' }).dblclick();
    await doc.getByRole('textbox', { name: 'Markdown source' }).fill('');
    await page.locator('.react-flow__pane').click({ position: { x: 50, y: 200 } });
    await expect(doc.getByRole('textbox', { name: 'Markdown source' })).toHaveCount(0);
    await expect(otherDoc.getByRole('heading', { name: 'Original' })).toHaveCount(0);

    const download = other.waitForEvent('download');
    await menuItem(other, otherDoc, 'Download');
    expect(await readFile(await (await download).path())).toHaveLength(0);
  } finally { await other.context().close(); await host.stop(); await cleanup(folder); }
});

test('overlapping Markdown edits retain the saved version and expose the stale draft', async ({ page, browser }) => {
  const folder = await project('Markdown conflicts '), host = await startHost(folder);
  const other = await (await browser.newContext()).newPage();
  try {
    await Promise.all([page.goto(host.browserUrl), other.goto(host.browserUrl)]);
    await addMarkdown(page, '# Original\n');
    const { id } = must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]');
    const first = node(page, id), second = node(other, id);
    await first.getByRole('heading', { name: 'Original' }).dblclick();
    await second.getByRole('heading', { name: 'Original' }).dblclick();
    const firstDraft = first.getByRole('textbox', { name: 'Markdown source' });
    const secondDraft = second.getByRole('textbox', { name: 'Markdown source' });
    await firstDraft.fill('# Saved version\n');
    await secondDraft.fill('# Stale draft\n');
    // Hold the peer's view at its starting revision to exercise the host's conflict check.
    await other.route('**/api/board?*', route => route.fulfill({ status: 204 }));
    await firstDraft.press('Escape');
    await expect.poll(async () => (await board(page, host.url)).revision).toBe(2);
    await secondDraft.press('Escape');
    await expect(other.getByRole('alert')).toContainText('This document has newer changes');
    await expect(first.getByRole('heading', { name: 'Saved version' })).toBeVisible();
    expect((await board(page, host.url)).revision).toBe(2);

    await second.getByRole('heading', { name: 'Stale draft' }).dblclick();
    await expect(secondDraft).toHaveValue('# Stale draft\n');
    await secondDraft.press('Escape');
    other.once('dialog', dialog => dialog.accept());
    await other.getByRole('button', { name: 'Reload saved board' }).click();
    await expect(second.getByRole('heading', { name: 'Saved version' })).toBeVisible();
  } finally { await other.context().close(); await host.stop(); await cleanup(folder); }
});

test('a second Markdown draft can begin before the first save is confirmed', async ({ page }) => {
  const folder = await project('Consecutive Markdown edits '), host = await startHost(folder);
  let confirm!: () => void, markCommitted!: () => void;
  const confirmation = new Promise<void>(resolve => { confirm = resolve; });
  const committed = new Promise<void>(resolve => { markCommitted = resolve; });
  try {
    await page.goto(host.browserUrl);
    await addMarkdown(page, '# Original\n');
    const { id } = must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]'), doc = node(page, id);
    const input = doc.getByRole('textbox', { name: 'Markdown source' });
    await page.route('**/api/commands', async route => {
      const response = await route.fetch();
      markCommitted();
      await confirmation;
      await route.fulfill({ response });
    }, { times: 1 });

    await doc.getByRole('heading', { name: 'Original' }).dblclick();
    await input.fill('# First draft\n');
    await input.press('Escape');
    await doc.getByRole('heading', { name: 'First draft' }).dblclick();
    await input.fill('# Second draft\n');
    await committed;
    confirm();
    await expect(page.locator('.board-status')).toHaveAttribute('data-state', 'unsaved');
    await input.press('Escape');
    await expect.poll(async () => (await board(page, host.url)).revision).toBe(3);
    await expect(doc.getByRole('heading', { name: 'Second draft' })).toBeVisible();
  } finally { confirm(); await host.stop(); await cleanup(folder); }
});

test('an uploaded HTML report keeps its layout, shares its canvas card, and downloads its original bytes after restart', async ({ page, browser }) => {
  const folder = await project('HTML documents '); let host = await startHost(folder);
  const peer = await (await browser.newContext()).newPage();
  const html = Buffer.from([
    '<!doctype html><html lang="en"><head>',
    '<style>body.report { background: rgb(224, 239, 250); } th { text-align: left; }</style>',
    '</head><body class="report"><main><h1>Release report</h1>',
    '<table><thead><tr><th>Result</th></tr></thead><tbody><tr><td>Passed</td></tr></tbody></table>',
    '</main></body></html>', '',
  ].join('\r\n'));
  try {
    await Promise.all([page.goto(host.browserUrl), peer.goto(host.browserUrl)]);
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await (await chooser).setFiles({ name: 'release.html', mimeType: '', buffer: html });
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(1);
    await saved(page);
    const added = await board(page, host.url), doc = must(added.objects[0], 'added.objects[0]');
    expect(doc.type).toBe('document');
    expect(must(added.assets[String(doc.content.assetId)], 'added.assets[String(doc.content.assetId)]')).toMatchObject({ mediaType: 'text/html', name: 'release.html' });

    const card = node(peer, doc.id), report = card.frameLocator('iframe');
    await expect(report.getByRole('heading', { name: 'Release report' })).toBeVisible();
    await expect(report.getByRole('cell', { name: 'Passed' })).toBeVisible();
    await expect(report.locator('body')).toHaveCSS('background-color', 'rgb(224, 239, 250)');
    await expect(node(page, doc.id).frameLocator('iframe').getByRole('heading')).toHaveText('Release report');

    await resizeTo(page, host.url, doc.id, 480, 600);
    await host.stop(); host = await startHost(folder);
    await peer.goto(host.browserUrl);
    await expect(report.getByRole('heading', { name: 'Release report' })).toBeVisible();
    expect((await board(peer, host.url)).objects[0]).toMatchObject({ id: doc.id, geometry: { width: 480, height: 600 } });

    const download = peer.waitForEvent('download');
    await menuItem(peer, card.getByText('release.html', { exact: true }), 'Download');
    const file = await download;
    expect(file.suggestedFilename()).toBe('release.html');
    expect(await readFile(await file.path())).toEqual(html);
  } finally { await peer.context().close(); await host.stop(); await cleanup(folder); }
});

test('a dropped HTML preview isolates the board while keeping the document card movable', async ({ page }) => {
  const folder = await project('HTML isolation '), host = await startHost(folder);
  const requests: string[] = [];
  const html = [
    '<h1>Static preview</h1>',
    '<script>document.body.dataset.scriptRan = "yes"</script>',
    '<style>h1 { background: url(/wb18-preview-probe/background); color: rgb(34, 51, 68); }</style>',
    '<img src="/wb18-preview-probe/picture" alt="External image">',
    `<picture><img src="data:image/png;base64,${png.toString('base64')}" alt="Embedded image"></picture>`,
    '<a href="/wb18-preview-probe/link">A reference</a>',
  ].join('');
  try {
    await page.route('**/wb18-preview-probe/**', route => {
      requests.push(route.request().url());
      return route.fulfill({ status: 204 });
    });
    await page.goto(host.browserUrl);
    const transfer = await page.evaluateHandle(source => {
      const data = new DataTransfer();
      data.items.add(new File([source], 'preview.html', { type: 'text/html' }));
      return data;
    }, html);
    await page.getByRole('region', { name: 'Board canvas' }).evaluate((canvas, dataTransfer) => {
      canvas.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer, clientX: 650, clientY: 440 }));
    }, transfer);
    await transfer.dispose();
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(1);
    await saved(page);
    const { id, geometry } = must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]');
    const doc = node(page, id), frame = doc.locator('iframe'), preview = doc.frameLocator('iframe');
    await expect(preview.getByRole('heading', { name: 'Static preview' })).toHaveCSS('color', 'rgb(34, 51, 68)');
    expect(await frame.evaluate((iframe: HTMLIFrameElement) => iframe.contentDocument)).toBeNull();
    await expect(preview.locator('body')).not.toHaveAttribute('data-script-ran', 'yes');
    await expect(preview.getByText('A reference')).toBeVisible();
    await expect(preview.getByText('A reference')).not.toHaveAttribute('href');
    await expect(preview.getByRole('img', { name: 'External image' })).not.toHaveAttribute('src');
    await expect(preview.getByRole('img', { name: 'Embedded image' })).toHaveJSProperty('naturalWidth', 1);
    expect(requests).toEqual([]);

    await page.getByRole('button', { name: 'Fit board' }).click();
    await moveTo(page, host.url, id, { x: geometry.x + 70 });
    const moved = must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]').geometry.x;
    expect(Math.abs(moved - geometry.x - 70)).toBeLessThan(2);
  } finally { await host.stop(); await cleanup(folder); }
});

test('images dropped or pasted onto a Markdown document added without them show in every browser and survive a restart', async ({ page, browser }) => {
  const folder = await project('Late images '); let host = await startHost(folder);
  const other = await (await browser.newContext()).newPage();
  try {
    await Promise.all([page.goto(host.browserUrl), other.goto(host.browserUrl)]);
    await addMarkdown(page, '# Findings\n\n![Capacity chart](figures/chart.png)\n\n![Cycle chart](Cycles.PNG)\n');
    const { id } = must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]');
    await expect(node(other, id).getByText('[Capacity chart]')).toBeVisible();

    const box = (await node(page, id).boundingBox())!;
    const transfer = await page.evaluateHandle(bytes => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array(bytes)], 'chart.png', { type: 'image/png' }));
      return data;
    }, [...png]);
    await node(page, id).evaluate((target, { dataTransfer, x, y }) => {
      target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer, clientX: x, clientY: y }));
    }, { dataTransfer: transfer, x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await transfer.dispose();
    await expect(node(page, id).getByRole('img', { name: 'Capacity chart' })).toBeVisible();
    await saved(page);
    await node(page, id).click();
    await page.evaluate(bytes => {
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([new Uint8Array(bytes)], 'cycles.png', { type: 'image/png' }));
      window.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    }, [...png]);
    await expect(node(page, id).getByRole('img', { name: 'Cycle chart' })).toBeVisible();
    await saved(page);

    const attached = await board(page, host.url);
    expect(attached.objects.map(o => o.type)).toEqual(['document']);
    expect(Object.keys(must(attached.objects[0], 'attached.objects[0]').content.images as object).sort()).toEqual(['Cycles.PNG', 'figures/chart.png']);
    const imageId = must((must(attached.objects[0], 'attached.objects[0]').content.images as Record<string, string>)['figures/chart.png'], '(attached.objects[0].content.images as Record<string, string>)[\'figures/chart.png\']');
    expect(attached.assets[imageId]).toMatchObject({ mediaType: 'image/png', name: 'chart.png' });
    const chart = node(other, id).getByRole('img', { name: 'Capacity chart' });
    await expect(chart).toHaveJSProperty('complete', true);
    const file = await other.request.get(new URL(`${await chart.getAttribute('src')}?download`, host.url).href);
    expect(Buffer.from(await file.body())).toEqual(png);

    await host.stop(); host = await startHost(folder);
    await page.goto(host.browserUrl); await saved(page);
    await expect(node(page, id).getByRole('img', { name: 'Capacity chart' })).toHaveJSProperty('complete', true);
  } finally { await other.context().close(); await host.stop(); await cleanup(folder); }
});
