import { defineConfig } from 'vite';
export default defineConfig({ build: { cssTarget: 'esnext', outDir: 'dist/client', emptyOutDir: true,
  rolldownOptions: { input: { board: 'index.html', image: 'image-preview.html' } } } });
