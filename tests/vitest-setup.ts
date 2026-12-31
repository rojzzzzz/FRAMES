import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import setupProfile from './global-setup';

export default async function setup() {
  const cleanup = await setupProfile();
  const report = join(process.env['FRAMES_TEST_PROFILE']!, 'codex-launches.log');
  const previousOptions = process.env['NODE_OPTIONS'];
  const preload = new URL('./guard-codex.mjs', import.meta.url).href;
  process.env['NODE_OPTIONS'] = [previousOptions, '--import=' + preload].filter(Boolean).join(' ');
  process.env['FRAMES_TEST_CODEX_REPORT'] = report;

  return async () => {
    try {
      // Some callers treat a startup failure as an empty model list. Report blocked launches even when they catch the error.
      const launches = await readFile(report, 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
        return '';
      });
      if (launches) throw new Error(launches.trim());
    } finally {
      if (previousOptions === undefined) delete process.env['NODE_OPTIONS'];
      else process.env['NODE_OPTIONS'] = previousOptions;
      delete process.env['FRAMES_TEST_CODEX_REPORT'];
      await cleanup();
    }
  };
}
