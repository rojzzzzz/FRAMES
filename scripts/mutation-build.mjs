import { build } from 'vite';

// Leave node_modules absent until Stryker links the installed dependencies after this build.
await build({ configLoader: 'native', cacheDir: '.scratch/vite-cache' });
