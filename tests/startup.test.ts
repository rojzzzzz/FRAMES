import { it, expect, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, utimes, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { join } from 'node:path';
import { launch } from '../src/server/host';
import { must, cleanup, object, project, startHost  } from './helpers';

it('starts from a project with spaces/Unicode, reuses its live host, then reopens its saved work after termination', async () => {
  const folder = await project('Windows project café '); let host: Awaited<ReturnType<typeof startHost>> | undefined;
  try {
    host = await startHost(folder); const base = await (await fetch(host.url + 'api/board')).json();
    const response = await fetch(host.url + 'api/commands', { method: 'POST', headers: { ...host.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'saved-before-stop', commands: [{ type: 'create', object: object('stable-object') }] }) });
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
    // The first launch opens a link that makes this browser the host; a repeated one has only the address.
    expect(opened).toEqual([expect.stringMatching(new RegExp(`^${first.url}#host=[A-Za-z0-9_-]{43}$`)), first.url]); expect(again.reused).toBe(true);
    expect([first.opened, second.opened]).toEqual([true, false]);
    const exchanged = await fetch(first.url + 'api/host-session', { method: 'POST', headers: { Origin: new URL(first.url).origin, 'X-Frames-Link': new URL(opened[0]!).hash.slice('#host='.length) } });
    expect(await exchanged.json()).toEqual({ credential: first.credential });
    expect((await (await fetch(first.url + 'api/board')).json()).id).not.toBe((await (await fetch(second.url + 'api/board')).json()).id);
    expect(first.url).not.toBe(second.url);
  } finally { await first?.stop(); await second?.stop(); await cleanup(a); await cleanup(b); }
});

// A launch asks the running host who it is, then for its Share link; a busy PC can be seconds behind with both.
it('reuses a running host that takes 3 s to answer', async () => {
  const folder = await project('Slow host ');
  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- test server; a throwing handler fails the test by timing out.
  const server = createServer(async (_request, response) => {
    await delay(3_000);
    response.end(JSON.stringify({ app: 'frames', instanceId: 'slow', publicUrl: 'https://share.example/' }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  try {
    await mkdir(join(folder, '.frames'), { recursive: true });
    // A lock without `guarded`, as an older host writes it, is checked by asking the host.
    await writeFile(join(folder, '.frames', 'server.lock'), JSON.stringify({ pid: process.pid, instanceId: 'slow', url }));
    expect(await launch(folder, { noOpen: true })).toMatchObject({ reused: true, url, publicUrl: 'https://share.example/' });
  } finally { server.closeAllConnections(); server.close(); await cleanup(folder); }
});

it('reopens saved work when a legacy host PID was reused', async () => {
  const folder = await project();
  let host: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    host = await launch(folder, { noOpen: true });
    const saved = await (await fetch(host.url + 'api/board')).json();
    await host.stop();

    const lock = join(folder, '.frames', 'server.lock');
    await writeFile(lock, JSON.stringify({ pid: process.pid, instanceId: crypto.randomUUID(), url: host.url }));
    // Fixed dates keep PID reuse independent of the test machine's process startup speed.
    const beforeProcessStarted = new Date('2100-01-01T00:00:00Z');
    await utimes(lock, beforeProcessStarted, beforeProcessStarted);

    host = await launch(folder, { noOpen: true, processStartedAt: async () => Date.parse('2101-01-01T00:00:00Z') });
    expect(await (await fetch(host.url + 'api/board')).json()).toEqual(saved);
  } finally {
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
    expect(replacements.map(host => host.url)).toEqual(Array(4).fill(must(writer, 'writer').url));
    expect(JSON.parse(await readFile(lockPath, 'utf8')).pid).toBe(must(writer, 'writer').child.pid);
    expect(await (await fetch(must(writer, 'writer').url + 'api/board')).json()).toEqual(saved);
  } finally {
    await original?.stop();
    await Promise.all(replacements.map(host => host.stop()));
    await cleanup(folder);
  }
});
it.each(['--claude-code', '--codex'])('rejects the removed %s option like any unknown option', async flag => {
  const folder = await project('Removed flag '); let output = '';
  try {
    const child = spawn(process.execPath, [join(process.cwd(), 'bin', 'frames.mjs'), '--no-open', '--local', flag], { cwd: folder, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stderr.on('data', chunk => { output += chunk; }); child.stdout.on('data', chunk => { output += chunk; });
    const [code] = await once(child, 'exit');
    expect(code).toBe(1); expect(output).toContain(`FRAMES: Unknown option ${flag}. Run frames --help.`);
  } finally { await cleanup(folder); }
});

it('says the board was not opened when opening browsers is turned off', async () => {
  const folder = await project('No browser ');
  let host: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    // Every test run sets FRAMES_OPEN_BROWSER=0, so the default opener does nothing here.
    host = await launch(folder);
    expect(host.opened).toBe(false);
  } finally { await host?.stop(); await cleanup(folder); }
});

it('prints a new host link for each Enter in its terminal', async () => {
  const folder = await project('Enter for a link ');
  const host = await startHost(folder);
  try {
    expect(host.output()).toContain('Press Enter for a new host link.');
    const printed = () => [...host.output().matchAll(/FRAMES (http:\/\/127\.0\.0\.1:\d+\/#host=[A-Za-z0-9_-]{43})\r?\n/g)].map(match => match[1]!);
    const before = printed().length;
    host.child.stdin.write('\n');
    await expect.poll(() => printed().length).toBe(before + 1);
    expect(new Set(printed()).size).toBe(before + 1);
  } finally { await host.stop(); await cleanup(folder); }
});

// A page that never traded its code leaves it in the history, so the one FRAMES opens by itself does not wait there for long.
it('lets the link it opened the browser with expire, and not the ones asked for in the terminal', async () => {
  const folder = await project('Expiring link '), opened: string[] = [];
  let host: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    host = await launch(folder, { opener: async url => { opened.push(url); } });
    const asked = host.hostLink();
    const trade = async (link: string) => (await fetch(new URL('api/host-session', link), { method: 'POST', headers: { 'X-Frames-Link': new URL(link).hash.slice('#host='.length) } })).status;
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 2 * 60_000 + 1 });
    expect(await trade(opened[0]!)).toBe(403);
    expect(await trade(asked)).toBe(200);
  } finally { vi.useRealTimers(); await host?.stop(); await cleanup(folder); }
});
