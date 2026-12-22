import { existsSync } from 'node:fs';
import { win32 } from 'node:path';

type Shell = { platform: NodeJS.Platform; env: Record<string, string | undefined>; exists: (path: string) => boolean };

const BASH_NAMES = ['bash.exe', 'sh.exe', 'bash', 'sh'];
const DEFAULT_FOLDERS = ['C:\\Program Files\\Git', 'C:\\Program Files (x86)\\Git'];
/** Folders Claude Code does not take a `git` from: a project's own tooling, not the person's Git for Windows. */
const NOT_THEIR_GIT = /(?:^|[\\/])(?:node_modules|\.venv|env)(?:[\\/]|$)/i;

/**
 * Whether Claude Code on this Windows host will offer its `Bash` tool, found the way its docs say: the bash named by
 * `CLAUDE_CODE_GIT_BASH_PATH`, else Git for Windows in its default folders, else the `bin\bash.exe` beside the `git` on the PATH.
 * Without it Claude Code's only shell is `PowerShell`. Anywhere but Windows the answer is no, because there `PowerShell` is opt-in.
 */
export function windowsHasGitBash({ platform, env, exists }: Shell = { platform: process.platform, env: process.env, exists: existsSync }): boolean {
  if (platform !== 'win32') return false;
  const named = env['CLAUDE_CODE_GIT_BASH_PATH'];
  if (named && BASH_NAMES.includes(win32.basename(named).toLowerCase()) && exists(named)) return true;
  if (DEFAULT_FOLDERS.some(folder => exists(win32.join(folder, 'bin', 'bash.exe')))) return true;
  const path = env['PATH'] ?? env['Path'] ?? '';
  return path.split(';').filter(Boolean).some(folder => !NOT_THEIR_GIT.test(folder) && exists(win32.join(folder, 'git.exe'))
    && exists(win32.join(folder, '..', 'bin', 'bash.exe')));
}
