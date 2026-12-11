import { build } from 'vite';
import { join, resolve } from 'node:path';

// Leave node_modules absent until Stryker links the installed dependencies after this build.
// The server is compiled from instrumented sandbox source by build:mutation.
// Browser code cannot activate those mutants; serve a production-sized client.
const root = process.env.FRAMES_MUTATION_SOURCE_ROOT ?? process.cwd();
await build({ root, configFile: join(root, 'vite.config.ts'), configLoader: 'native',
  cacheDir: resolve('.scratch/vite-cache'), build: { outDir: resolve('dist/client'), emptyOutDir: true } });
