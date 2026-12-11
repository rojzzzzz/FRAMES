import { it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { cleanup, project } from './helpers';

it('generates notices when optional binaries for other platforms were not installed', async () => {
  const folder = await project();
  try {
    await writeFile(join(folder, 'package-lock.json'), JSON.stringify({ packages: {
      'node_modules/other-platform': { optional: true, os: ['linux'] },
    } }));
    execFileSync(process.execPath, [resolve('scripts/notices.mjs')], { cwd: folder });
    expect(await readFile(join(folder, 'THIRD_PARTY_NOTICES.txt'), 'utf8')).toContain('FRAMES runtime dependency notices.');
  } finally {
    await cleanup(folder);
  }
});

it('includes Koffi’s license for its installed platform binary', async () => {
  const folder = await project();
  try {
    const binary = 'node_modules/@koromix/koffi-win32-x64';
    await mkdir(join(folder, binary), { recursive: true });
    await mkdir(join(folder, 'node_modules/koffi'), { recursive: true });
    await writeFile(join(folder, 'package-lock.json'), JSON.stringify({ packages: { [binary]: { optional: true } } }));
    await writeFile(join(folder, binary, 'package.json'), JSON.stringify({ name: '@koromix/koffi-win32-x64', version: '3.5.0', license: 'MIT' }));
    await writeFile(join(folder, 'node_modules/koffi/LICENSE.txt'), 'Native library license.\n');
    execFileSync(process.execPath, [resolve('scripts/notices.mjs')], { cwd: folder });
    expect(await readFile(join(folder, 'THIRD_PARTY_NOTICES.txt'), 'utf8')).toContain('@koromix/koffi-win32-x64@3.5.0 (MIT)\n\nNative library license.');
  } finally {
    await cleanup(folder);
  }
});
