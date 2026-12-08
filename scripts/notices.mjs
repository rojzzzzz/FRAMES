import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
const text = ['FRAMES runtime dependency notices. Generated from the pinned installed packages.\n'];
let count = 0;
for (const [path, entry] of Object.entries(lock.packages)) {
  if (!path || entry.dev) continue;
  const pkg = JSON.parse(await readFile(join(path, 'package.json'), 'utf8'));
  const files = (await readdir(path)).filter(name => /^(licen[cs]e|copying|notice)(\.|$)/i.test(name));
  text.push(`\n${'='.repeat(72)}\n${pkg.name}@${pkg.version} (${pkg.license})\n`);
  if (!files.length && pkg.name === 'react-compiler-runtime') {
    text.push('Upstream: https://github.com/facebook/react/blob/main/LICENSE\n'); text.push(await readFile('node_modules/react/LICENSE', 'utf8'));
  } else {
    if (!files.length) throw new Error(`Missing runtime license notice for ${pkg.name}.`);
    for (const name of files) text.push(`${name}\n${await readFile(join(path, name), 'utf8')}\n`);
  }
  count++;
}
await writeFile('THIRD_PARTY_NOTICES.txt', text.join('\n').replace(/\r\n/g, '\n'));
console.log(`Preserved original license notices for ${count} runtime packages.`);
