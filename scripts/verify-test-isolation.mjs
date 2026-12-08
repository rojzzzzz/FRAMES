// Proves a full `npm test` leaves the real home folder and browser profiles unchanged: `npm run test:isolation`.
import { readdirSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const home = homedir();
const local = process.env.LOCALAPPDATA ?? join(home, '.cache');
const roaming = process.env.APPDATA ?? join(home, '.config');
// Folders FRAMES could write to, listed in full; and browser profile roots, listed one level deep (a running browser rewrites its own files).
const frames = [join(home, '.frames'), join(home, '.codex', 'generated_images'), join(roaming, 'FRAMES'), join(roaming, 'frames'), join(local, 'FRAMES'), join(local, 'frames')];
const browsers = [join(local, 'Microsoft/Edge/User Data'), join(local, 'Google/Chrome/User Data'), join(home, 'Library/Application Support/Google/Chrome'), join(home, '.config/google-chrome'), join(home, '.config/microsoft-edge'), join(home, '.mozilla/firefox')];

function list(folder, deep) {
  let names;
  try { names = readdirSync(folder); } catch { return deep ? ['(absent)'] : []; }
  return names.flatMap(name => {
    const path = join(folder, name);
    const info = deep ? statSync(path, { throwIfNoEntry: false }) : undefined;
    return info?.isDirectory() ? [name + '/', ...list(path, true).map(child => name + '/' + child)] : [deep && info ? `${name} ${info.size} ${info.mtimeMs}` : name];
  });
}
const snapshot = () => ({ ...Object.fromEntries(frames.map(folder => [folder, list(folder, true)])), ...Object.fromEntries(browsers.map(folder => [folder, list(folder, false)])),
  [tmpdir()]: readdirSync(tmpdir()).filter(name => name.startsWith('frames-test-profile-')) });

const before = snapshot();
const run = spawnSync('npm', ['test'], { stdio: 'inherit', shell: true, env: { ...process.env, FRAMES_OPEN_BROWSER: undefined } });
const after = snapshot();
const changed = Object.keys(before).filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
for (const key of changed) console.error(`Changed by the test run: ${key}`);
if (run.status !== 0) process.exit(run.status ?? 1);
if (changed.length) process.exit(1);
console.log(`Test run left ${Object.keys(before).length} watched locations unchanged.`);
