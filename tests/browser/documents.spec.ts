import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { cleanup, project, startHost } from '../helpers';
import { board, menuItem, node, resizeTo, saved } from './canvas';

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
    await Promise.all([page.goto(host.url), other.goto(host.url)]); await Promise.all([saved(page), saved(other)]);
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
    const sourceAsset = added.assets[documentObject.content.assetId as string], images = documentObject.content.images as Record<string, string>;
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
    await page.goto(host.url); await saved(page);
    const reopened = (await board(page, host.url)).objects.find(o => o.id === id)!;
    expect(reopened).toMatchObject({ type: 'document', content: documentObject.content, geometry: { width: 520, height: 640 } });
    await expect(node(page, id).getByRole('heading', { level: 1 })).toHaveText('Battery research');
    expect(errors).toEqual([]);
  } finally { await other.context().close(); await host.stop(); await cleanup(folder); }
});
