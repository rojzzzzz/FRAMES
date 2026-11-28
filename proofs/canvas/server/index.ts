import { readFile } from 'node:fs/promises';
import { parseBoard } from '../src/document.ts';
import { createProofServer } from './service.ts';

const initial = parseBoard(await readFile(new URL('../public/fixtures/board.json', import.meta.url), 'utf8'));
const port = Number(process.env.FRAMES_PROOF_PORT ?? 5174);
const server = createProofServer(initial);
server.listen(port, '127.0.0.1', () => console.log(`Collaboration proof: http://127.0.0.1:${port}/?shared`));
server.on('error', error => { console.error(error.message); process.exitCode = 1; });
