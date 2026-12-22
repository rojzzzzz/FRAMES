import { expect, it } from 'vitest';
import { windowsHasGitBash } from '../src/server/git-bash';

const present = (...files: string[]) => (path: string) => files.includes(path);
const windows = (files: string[], env: Record<string, string> = {}) => windowsHasGitBash({ platform: 'win32', env, exists: present(...files) });

it('finds Git Bash in the default Git for Windows folder', () => {
  expect(windows(['C:\\Program Files\\Git\\bin\\bash.exe'])).toBe(true);
});

it('finds Git Bash in the 32-bit default folder', () => {
  expect(windows(['C:\\Program Files (x86)\\Git\\bin\\bash.exe'])).toBe(true);
});

it('finds Git Bash beside a git on the PATH', () => {
  const env = { PATH: 'C:\\Windows;D:\\Tools\\Git\\cmd' };
  expect(windows(['D:\\Tools\\Git\\cmd\\git.exe', 'D:\\Tools\\Git\\bin\\bash.exe'], env)).toBe(true);
});

it('does not trust a git under node_modules', () => {
  const env = { PATH: 'D:\\app\\node_modules\\.bin' };
  expect(windows(['D:\\app\\node_modules\\.bin\\git.exe', 'D:\\app\\node_modules\\bin\\bash.exe'], env)).toBe(false);
});

it('uses the bash the CLAUDE_CODE_GIT_BASH_PATH variable names when the file is there', () => {
  expect(windows(['E:\\sh\\bash.exe'], { CLAUDE_CODE_GIT_BASH_PATH: 'E:\\sh\\bash.exe' })).toBe(true);
});

it('ignores a variable that names a file Claude Code would not accept, or a missing one', () => {
  expect(windows(['E:\\sh\\git-bash.exe'], { CLAUDE_CODE_GIT_BASH_PATH: 'E:\\sh\\git-bash.exe' })).toBe(false);
  expect(windows([], { CLAUDE_CODE_GIT_BASH_PATH: 'E:\\sh\\bash.exe' })).toBe(false);
});

it('says no when Git for Windows is nowhere to be found', () => {
  expect(windows([], { PATH: 'C:\\Windows;C:\\Windows\\System32' })).toBe(false);
});

it('says no off Windows, whatever files exist', () => {
  expect(windowsHasGitBash({ platform: 'linux', env: {}, exists: () => true })).toBe(false);
  expect(windowsHasGitBash({ platform: 'darwin', env: {}, exists: () => true })).toBe(false);
});

it('reads the PATH under either spelling of its name', () => {
  expect(windows(['D:\\Tools\\Git\\cmd\\git.exe', 'D:\\Tools\\Git\\bin\\bash.exe'], { Path: 'D:\\Tools\\Git\\cmd' })).toBe(true);
});

it('does not trust a git inside a virtual environment folder either', () => {
  expect(windows(['D:\\app\\.venv\\Scripts\\git.exe', 'D:\\app\\.venv\\bin\\bash.exe'], { PATH: 'D:\\app\\.venv\\Scripts' })).toBe(false);
  expect(windows(['D:\\app\\env\\cmd\\git.exe', 'D:\\app\\env\\bin\\bash.exe'], { PATH: 'D:\\app\\env\\cmd' })).toBe(false);
});
