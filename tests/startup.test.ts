import { it, expect } from 'vitest';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { launch } from '../src/server/host';
import { cleanup, object, project, startHost } from './helpers';

it('starts from a project with spaces/Unicode, reuses its live host, then reopens its saved work after termination', async () => {
  const folder = await project('Windows project café '); let host: Awaited<ReturnType<typeof startHost>> | undefined;
  try {
    host = await startHost(folder); const base = await (await fetch(host.url + 'api/board')).json();
    const response = await fetch(host.url + 'api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'saved-before-stop', commands: [{ type: 'create', object: object('stable-object') }] }) });
    expect(response.status).toBe(200); const saved = await response.json();
    const duplicate = await startHost(folder); if (duplicate.child.exitCode === null) await once(duplicate.child, 'exit');
    expect(duplicate.url).toBe(host.url); expect(duplicate.output()).toContain('already running'); expect(duplicate.child.exitCode).toBe(0);
    await host.stop(); host = await startHost(folder);
    expect(await (await fetch(host.url + 'api/board')).json()).toEqual(saved); expect(saved.id).toBe(base.id);
    expect(JSON.parse(await readFile(folder + '/.frames/board.json', 'utf8'))).toEqual(saved);
  } finally { await host?.stop(); await cleanup(folder); }
});
it('passes the real board URL to browser opening on both initial and repeated launches, and isolates projects', async () => {
  const a = await project('Project one '), b = await project('Project two '), opened: string[] = [];
  const opener = async (url: string) => { opened.push(url); };
  let first: Awaited<ReturnType<typeof launch>> | undefined, second: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    first = await launch(a, { opener }); const again = await launch(a, { opener }); second = await launch(b, { noOpen: true });
    expect(opened).toEqual([first.url, first.url]); expect(again.reused).toBe(true);
    expect((await (await fetch(first.url + 'api/board')).json()).id).not.toBe((await (await fetch(second.url + 'api/board')).json()).id);
    expect(first.url).not.toBe(second.url);
  } finally { await first?.stop(); await second?.stop(); await cleanup(a); await cleanup(b); }
});
