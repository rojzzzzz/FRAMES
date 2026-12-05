import { copyFile } from 'node:fs/promises';
await copyFile('LICENSE', 'dist/client/LICENSE');
await copyFile('THIRD_PARTY_NOTICES.txt', 'dist/client/THIRD_PARTY_NOTICES.txt');
await copyFile('src/client/assets/ArchivoBlack-OFL.txt', 'dist/client/ArchivoBlack-OFL.txt');
