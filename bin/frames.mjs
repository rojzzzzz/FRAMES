#!/usr/bin/env node
import { resolve } from 'node:path';
import { access } from 'node:fs/promises';

if (Number(process.versions.node.split('.')[0]) < 24) {
  console.error('FRAMES requires Node.js 24 LTS or newer. Install it, then run frames again.'); process.exitCode = 1;
} else {
  try {
    const args = process.argv.slice(2); let project = process.cwd(), noOpen = false, port = 0, hasProject = false;
    if (args.includes('--help') || args.includes('-h')) {
      console.log('frames [project-folder] [--port number] [--no-open]\n\nStarts the project board and opens your browser. Run from your project folder.\n--no-open keeps the server running without opening a browser.');
    } else {
      for (let index = 0; index < args.length; index++) {
        const value = args[index];
        if (value === '--no-open') noOpen = true;
        else if (value === '--port') {
          const raw = args[++index]; port = Number(raw);
          if (!raw || !/^\d+$/.test(raw) || !Number.isInteger(port) || port < 0 || port > 65535) throw new Error('--port must be a number from 0 through 65535.');
        } else if (value.startsWith('-')) throw new Error(`Unknown option ${value}. Run frames --help.`);
        else { if (hasProject) throw new Error('Choose one project folder. Quote paths that contain spaces.'); project = resolve(value); hasProject = true; }
      }
      await access(new URL('../dist/server/host.js', import.meta.url)).catch(() => { throw new Error('FRAMES has not been built. Run npm ci and npm run build in the FRAMES source folder first.'); });
      const { launch } = await import('../dist/server/host.js');
      const host = await launch(project, { noOpen, port });
      console.log(`FRAMES ${host.url}${host.reused ? ' (already running)' : ''}`);
      if (!host.reused) {
        const stop = () => { void host.stop().catch(error => { console.error(error.message); process.exitCode = 1; }); };
        process.once('SIGINT', stop); process.once('SIGTERM', stop);
      }
    }
  } catch (error) {
    console.error(`FRAMES: ${error.message}`); process.exitCode = 1;
  }
}
