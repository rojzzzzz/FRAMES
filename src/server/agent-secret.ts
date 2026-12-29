import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { link, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { replaceFile } from './replace-file.ts';

const run = promisify(execFile);
/** Host state in `.frames`, and temporary files a crash can leave behind, that must never be committed with the board. */
const IGNORED = ['agent-secret', 'agents.json', 'members.json', 'debates/', 'renders/', 'logs/', 'runs/', 'recovery/', 'join-uploads/', 'server.lock', 'server.lock.pending', 'server.guard', '*.tmp'];
const readIfPresent = (file: string) => readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
  if (error.code === 'ENOENT') return undefined;
  throw error;
});

/** Adds `entries` to `.frames/.gitignore` unless they are already there. */
export async function ignoreInFrames(folder: string, entries: string[]) {
  const file = join(folder, '.gitignore');
  const existing = await readIfPresent(file) ?? '';
  const lines = new Set(existing.split(/\r?\n/));
  const missing = entries.filter(entry => !lines.has(entry));
  if (missing.length) await writeFile(file, existing + (existing && !existing.endsWith('\n') ? '\n' : '') + missing.join('\n') + '\n');
}

/** Lets only the current user read or change `file`. Windows ignores POSIX modes, so its ACL is replaced instead. */
async function ownerOnly(file: string) {
  if (process.platform !== 'win32') return;
  const user = process.env['USERDOMAIN'] ? `${process.env['USERDOMAIN']}\\${process.env['USERNAME']}` : process.env['USERNAME'];
  if (!user) throw new Error('Cannot protect .frames/agent-secret: the Windows user name is unknown.');
  const icacls = join(process.env['SystemRoot'] ?? 'C:/Windows', 'System32', 'icacls.exe');
  await run(icacls, [file, '/inheritance:r', '/grant:r', `${user}:F`], { windowsHide: true });
}

/**
 * The project's owner-only agent secret. Only a new host holding the project lock rotates it.
 */
export async function agentSecret(project: string, { rotate = false } = {}): Promise<string> {
  const folder = join(project, '.frames');
  const file = join(folder, 'agent-secret');
  await mkdir(folder, { recursive: true });
  // Scratch folder for charts and diagrams agents render, so a tool can save into it on a fresh project.
  await mkdir(join(folder, 'renders'), { recursive: true });
  await ignoreInFrames(folder, IGNORED);
  const existing = !rotate && (await readIfPresent(file))?.trim();
  if (existing) return existing;
  // Protect the file before it holds the secret.
  const temporary = join(folder, `.agent-secret-${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, '', { flag: 'wx', mode: 0o600 });
    await ownerOnly(temporary);
    await writeFile(temporary, randomBytes(32).toString('base64url') + '\n');
    if (rotate) await replaceFile(temporary, file);
    else await link(temporary, file).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
  } finally {
    await unlink(temporary).catch(() => { /* Best-effort cleanup of the temporary file; nothing depends on it. */ });
  }
  return (await readFile(file, 'utf8')).trim();
}
