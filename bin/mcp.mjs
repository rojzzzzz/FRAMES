import { resolve } from 'node:path';

export async function mcp(args, load) {
  if (args.includes('--help') || args.includes('-h')) {
    console.log('frames mcp [--project path] [--name name]');
    return;
  }
  let project = process.cwd(), name;
  for (let index = 0; index < args.length; index++) {
    const option = args[index];
    if (option !== '--project' && option !== '--name') throw new Error('Unknown option ' + option + '. Run frames mcp --help.');
    const value = args[++index];
    if (!value?.trim() || value.startsWith('--')) throw new Error(option + ' requires a value.');
    if (option === '--project') project = resolve(value);
    else name = value;
  }
  const { serveMcp } = await load('mcp');
  await serveMcp(project, name);
}
