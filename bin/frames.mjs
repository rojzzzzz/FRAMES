#!/usr/bin/env node
import { resolve } from 'node:path';
import { access } from 'node:fs/promises';
import { createInterface } from 'node:readline';

async function load(module) {
  const entry = new URL('../dist/server/' + module + '.js', import.meta.url);
  await access(entry).catch(() => { throw new Error('FRAMES has not been built. Run npm ci and npm run build in the FRAMES source folder first.'); });
  return import(entry.href);
}

async function mcp(args) {
  if (args.includes('--help') || args.includes('-h')) {
    console.log('frames mcp [--project path] [--name name]');
    return;
  }
  let project = process.cwd(), name, hostInstance;
  for (let index = 0; index < args.length; index++) {
    const option = args[index];
    if (option !== '--project' && option !== '--name' && option !== '--host-instance') throw new Error('Unknown option ' + option + '. Run frames mcp --help.');
    const value = args[++index];
    if (!value?.trim() || value.startsWith('--')) throw new Error(option + ' requires a value.');
    if (option === '--project') project = resolve(value);
    else if (option === '--name') name = value;
    else hostInstance = value;
  }
  const { serveMcp } = await load('mcp');
  await serveMcp(project, name, hostInstance);
}

async function archive(command, args) {
  const { archiveCommand } = await load('archive-cli');
  console.log(await archiveCommand(command, args));
}

if (Number(process.versions.node.split('.')[0]) < 24) {
  console.error('FRAMES requires Node.js 24 LTS or newer. Install it, then run frames again.'); process.exitCode = 1;
} else {
  try {
    const args = process.argv.slice(2); let project = process.cwd(), noOpen = false, port = 0, hasProject = false, share = true;
    if (args[0] === 'mcp') {
      await mcp(args.slice(1));
    } else if (args[0] === 'export' || args[0] === 'import') {
      await archive(args[0], args.slice(1));
    } else if (args.includes('--help') || args.includes('-h')) {
      console.log('frames [project-folder] [--port number] [--no-open] [--local]\nframes mcp [--project path] [--name name]\nframes export [project-folder] [--out file.frames]\nframes import <archive> [project-folder]\n\nStarts the project board and opens your browser on it as Host. Run from your project folder.\nPress Enter in this terminal for a new host link; each link works once.\n--no-open prints the host link instead of opening a browser.\n--local starts without public sharing.\nTurn agents on from the Agents step of your join menu.');
    } else {
      for (let index = 0; index < args.length; index++) {
        const value = args[index];
        if (value === '--no-open') noOpen = true;
        else if (value === '--local') share = false;
        else if (value === '--port') {
          const raw = args[++index]; port = Number(raw);
          if (!raw || !/^\d+$/.test(raw) || !Number.isInteger(port) || port < 0 || port > 65535) throw new Error('--port must be a number from 0 through 65535.');
        } else if (value.startsWith('-')) throw new Error(`Unknown option ${value}. Run frames --help.`);
        else { if (hasProject) throw new Error('Choose one project folder. Quote paths that contain spaces.'); project = resolve(value); hasProject = true; }
      }
      const { launch } = await load('host');
      const host = await launch(project, { noOpen, port, share });
      // With no browser opened, the printed line is the only way in, so it carries a host link.
      console.log(host.reused ? `FRAMES ${host.url} (already running). Press Enter in its terminal for a new host link.` : `FRAMES ${host.opened ? host.url : host.hostLink()}`);
      if (host.publicUrl) console.log(`Share ${host.publicUrl}`);
      if (!host.reused) {
        // A host link works once, so the terminal hands out another whenever asked.
        const enter = createInterface({ input: process.stdin });
        enter.on('line', () => console.log(`FRAMES ${host.hostLink()}`));
        console.log('Press Enter for a new host link.');
        const stop = () => { enter.close(); process.stdin.destroy(); void host.stop().catch(error => { console.error(error.message); process.exitCode = 1; }); };
        process.once('SIGINT', stop); process.once('SIGTERM', stop);
      }
    }
  } catch (error) {
    console.error(`FRAMES: ${error.message}`); process.exitCode = 1;
  }
}
