import { it, expect } from 'vitest';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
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

it.skipIf(process.platform !== 'win32')('reopens saved work when Windows has reused a legacy host PID', async () => {
  const folder = await project();
  let host: Awaited<ReturnType<typeof startHost>> | undefined;
  const unrelated = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { windowsHide: true });
  const exited = once(unrelated, 'exit');
  try {
    host = await startHost(folder);
    const saved = await (await fetch(host.url + 'api/board')).json();
    await host.stop();

    const lock = join(folder, '.frames', 'server.lock');
    await writeFile(lock, JSON.stringify({ pid: unrelated.pid, instanceId: crypto.randomUUID(), url: host.url }));
    const beforeProcessStarted = new Date(Date.now() - 60_000);
    await utimes(lock, beforeProcessStarted, beforeProcessStarted);

    host = await startHost(folder);
    expect(await (await fetch(host.url + 'api/board')).json()).toEqual(saved);
    expect(unrelated.exitCode).toBeNull();
  } finally {
    unrelated.kill();
    await exited;
    await host?.stop();
    await cleanup(folder);
  }
});

it('reclaims a killed host and reuses one replacement across simultaneous launches', async () => {
  const folder = await project();
  let original: Awaited<ReturnType<typeof startHost>> | undefined;
  const replacements: Awaited<ReturnType<typeof startHost>>[] = [];
  try {
    original = await startHost(folder);
    const saved = await (await fetch(original.url + 'api/board')).json();
    const exited = once(original.child, 'exit');
    original.child.kill('SIGKILL');
    await exited;
    const lockPath = join(folder, '.frames', 'server.lock');
    expect(JSON.parse(await readFile(lockPath, 'utf8')).pid).toBe(original.child.pid);

    const launches = await Promise.allSettled(Array.from({ length: 4 }, async () => {
      replacements.push(await startHost(folder));
    }));
    for (const result of launches) {
      if (result.status === 'rejected') throw result.reason;
    }

    const writers = replacements.filter(host => !host.output().includes('already running'));
    expect(writers).toHaveLength(1);
    const [writer] = writers;
    expect(replacements.map(host => host.url)).toEqual(Array(4).fill(writer.url));
    expect(JSON.parse(await readFile(lockPath, 'utf8')).pid).toBe(writer.child.pid);
    expect(await (await fetch(writer.url + 'api/board')).json()).toEqual(saved);
  } finally {
    await original?.stop();
    await Promise.all(replacements.map(host => host.stop()));
    await cleanup(folder);
  }
});
it('warns that --claude-code and --codex are deprecated while still enabling the agent', async () => {
  const folder = await project('Deprecated flags '), warnings: string[] = []; let host: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    host = await launch(folder, { noOpen: true, share: false, codex: true, warn: message => { warnings.push(message); } });
    expect(warnings).toEqual(['--claude-code and --codex are deprecated and will be removed in the next version. Turn agents on from the Agents step of your join menu in the browser.']);
    expect(JSON.parse(await readFile(folder + '/.frames/agents.json', 'utf8')).agents.codex.enabled).toBe(true);
  } finally { await host?.stop(); await cleanup(folder); }
});
it('prints no deprecation warning when no agent flag is given', async () => {
  const folder = await project('No flags '), warnings: string[] = []; let host: Awaited<ReturnType<typeof launch>> | undefined;
  try { host = await launch(folder, { noOpen: true, share: false, warn: message => { warnings.push(message); } }); expect(warnings).toEqual([]); }
  finally { await host?.stop(); await cleanup(folder); }
});
