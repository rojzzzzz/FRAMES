import { globSync, readFileSync } from 'node:fs';
import { messageImports } from './test-message-imports.ts';

for (const file of globSync('tests/**/*.{ts,tsx,js,mjs}')) {
  const errors = messageImports(readFileSync(file, 'utf8'), file);
  if (errors.length) {
    console.error(`${file}: spell out expected message text instead of importing it (${errors.join(', ')}).`);
    process.exitCode = 1;
  }
}
