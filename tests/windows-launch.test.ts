import { execFile, spawn } from 'node:child_process';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import type { Board, ChangeRequest } from '../src/domain/board';
import { killWindowsTree } from './process-tree';
import { must, cleanup, object, project, repository, waitForHost  } from './helpers';

const run = promisify(execFile);

const windows = process.platform === 'win32';
// Opening the real default browser leaves a tab and a cookie in the person's own profile, so it runs only when asked.
const realBrowser = windows && process.env['FRAMES_TEST_BROWSER'] === '1';

it.skipIf(!windows)('frames.cmd reuses the running project', async () => {
  const folder = await project();
  let host: Awaited<ReturnType<typeof startWindowsHost>> | undefined;
  try {
    host = await startWindowsHost(folder);
    const { shell, args, options } = windowsCommand(folder, true);
    const { stdout } = await run(shell, args, { ...options, timeout: 15_000 });
    expect(stdout).toContain(`FRAMES ${host.url} (already running)`);
  } finally {
    await host?.stop();
    await cleanup(folder);
  }
}, 45_000);

it.skipIf(!realBrowser)('frames.cmd opens the running project in the Windows default browser', async () => {
  const folder = await project();
  let host: Awaited<ReturnType<typeof startWindowsHost>> | undefined;
  try {
    host = await startWindowsHost(folder);
    const { shell, args, options } = windowsCommand(folder);
    const reopened = run(shell, args, { ...options, timeout: 15_000 });
    const browser = waitForWindowsBoardTab(host.url, basename(folder));
    const [launch, opened] = await Promise.allSettled([reopened, browser]);
    if (launch.status === 'rejected') throw launch.reason;
    if (opened.status === 'rejected') throw opened.reason;
    expect(launch.value.stdout).toContain(`FRAMES ${host.url} (already running)`);
  } finally {
    await host?.stop();
    await cleanup(folder);
  }
}, 45_000);

it.skipIf(!windows)('attributes object creation and edits in the board served by frames.cmd', async () => {
  const folder = await project();
  let host: Awaited<ReturnType<typeof startWindowsHost>> | undefined;
  try {
    host = await startWindowsHost(folder);
    const { ownerId, participants } = await readBoard(host.url);
    expect(participants[ownerId]).toMatchObject({ id: ownerId, name: 'Host', kind: 'human' });

    const suppliedAt = '2000-01-01T00:00:00.000Z';
    const note = { ...object(), provenance: { createdBy: 'client', createdAt: suppliedAt, updatedBy: 'client', updatedAt: suppliedAt } };
    const beforeCreate = Date.now();
    await submit(host, { id: 'create-note', commands: [{ type: 'create', object: note }] });
    const created = await readBoard(host.url);
    const [createdNote] = created.objects;
    const { createdAt } = must(createdNote, 'createdNote').provenance;
    expect(createdNote).toMatchObject({ id: note.id, provenance: {
      createdBy: ownerId, createdAt, updatedBy: ownerId, updatedAt: createdAt,
    } });
    expect(created.history[0]).toMatchObject({ id: 'create-note', actorId: ownerId, timestamp: createdAt });
    expectCommitTime(createdAt, beforeCreate);

    await expect.poll(() => Date.now()).toBeGreaterThan(Date.parse(createdAt) + CLOCK_SKEW_MS);
    const beforeEdit = Date.now();
    await submit(host, { id: 'edit-note', commands: [{
      type: 'set', objectId: note.id, field: 'text', value: 'Edited after creation',
      expected: must(createdNote, 'createdNote').versions.text, incarnation: must(createdNote, 'createdNote').incarnation,
    }] });
    const edited = await readBoard(host.url);
    const [editedNote] = edited.objects;
    const { updatedAt } = must(editedNote, 'editedNote').provenance;
    expect(editedNote).toMatchObject({ id: note.id, content: { text: 'Edited after creation' }, provenance: {
      createdBy: ownerId, createdAt, updatedBy: ownerId, updatedAt,
    } });
    expect(edited.history[1]).toMatchObject({ id: 'edit-note', actorId: ownerId, timestamp: updatedAt });
    expectCommitTime(updatedAt, beforeEdit);
    // Both from the host's clock, so this comparison is exact.
    expect(Date.parse(updatedAt)).toBeGreaterThan(Date.parse(createdAt));

    await host.stop();
    host = await startWindowsHost(folder);
    expect(await readBoard(host.url)).toEqual(edited);
  } finally {
    await host?.stop();
    await cleanup(folder);
  }
});

async function readBoard(url: string): Promise<Board> {
  const response = await fetch(new URL('api/board', url), { signal: AbortSignal.timeout(5_000) });
  expect(response.status).toBe(200);
  return response.json();
}

async function submit({ url, headers }: { url: string; headers: Record<string, string> }, request: ChangeRequest) {
  const response = await fetch(new URL('api/commands', url), {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(request),
    signal: AbortSignal.timeout(5_000),
  });
  expect(response.status, await response.text()).toBe(200);
}

// The host's Date.now() and this process's can disagree on Windows: up to 12 ms measured, either way.
const CLOCK_SKEW_MS = 50;

function expectCommitTime(timestamp: string, beforeRequest: number) {
  const recorded = Date.parse(timestamp);
  expect(new Date(recorded).toISOString()).toBe(timestamp);
  expect(recorded).toBeGreaterThanOrEqual(beforeRequest - CLOCK_SKEW_MS);
  expect(recorded).toBeLessThanOrEqual(Date.now() + CLOCK_SKEW_MS);
}

function windowsCommand(folder: string, startOnly = false) {
  const args = ['/d', '/s', '/c', `""%FRAMES_TEST_COMMAND%" --local${startOnly ? ' --no-open' : ''}"`];
  const options = {
    cwd: folder,
    env: { ...process.env, FRAMES_TEST_COMMAND: join(repository, 'frames.cmd') },
    windowsHide: true,
    windowsVerbatimArguments: true,
  };
  const shell = process.env['ComSpec'] ?? 'cmd.exe';
  return { shell, args, options };
}

function startWindowsHost(folder: string) {
  const { shell, args, options } = windowsCommand(folder, true);
  const child = spawn(shell, args, { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
  return waitForHost(child, async () => {
    // This invocation uses --no-open, so its process tree belongs to this test.
    await killWindowsTree(child);
  });
}

function waitForWindowsBoardTab(url: string, title: string) {
  const powershell = join(process.env['SystemRoot'] ?? 'C:/Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return run(powershell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(repository, 'tests', 'windows-board-tab.ps1'), url, title],
    { windowsHide: true, timeout: 25_000 });
}
