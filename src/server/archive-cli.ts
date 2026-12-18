import { resolve } from 'node:path';
import { BoardError } from '../domain/board.ts';
import { importArchive, saveArchive } from './archive.ts';

const USAGE = { export: 'frames export [project-folder] [--out file.frames]', import: 'frames import <archive> [project-folder]' } as const;
/** The words after the command: positional arguments, and the value of each option in `options`. */
function parse(command: keyof typeof USAGE, args: string[], options: string[]) {
  const positional: string[] = [], values: Record<string, string> = {};
  for (let index = 0; index < args.length; index++) {
    const argument = args[index]!;
    if (options.includes(argument)) {
      const value = args[++index];
      if (!value?.trim() || value.startsWith('--')) throw new BoardError(`${argument} requires a value.`);
      values[argument] = value;
    } else if (argument.startsWith('--')) throw new BoardError(`Unknown option ${argument}. Use ${USAGE[command]}.`);
    else positional.push(argument);
  }
  return { positional, values };
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** `frames export` and `frames import`: moves a board between project folders as one .frames archive. */
export async function archiveCommand(command: 'export' | 'import', args: string[]): Promise<string> {
  if (command === 'export') {
    const { positional, values } = parse(command, args, ['--out']);
    if (positional.length > 1) throw new BoardError(`Choose one project folder. Use ${USAGE.export}.`);
    return `Exported ${await saveArchive(resolve(positional[0] ?? '.'), values['--out'])}`;
  }
  const { positional } = parse(command, args, []);
  const [archive, folder, extra] = positional;
  if (!archive || extra !== undefined) throw new BoardError(`Name the .frames archive to import: ${USAGE.import}`);
  const project = resolve(folder ?? '.');
  const imported = await importArchive(resolve(archive), project).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new BoardError(`Cannot read ${resolve(archive)}: no such file.`);
    throw error;
  });
  return `Imported "${imported.title}" (${count(imported.objects, 'object')}, ${count(imported.files, 'file')}) into ${project}. Open it with: frames${folder === undefined ? '' : ` "${project}"`}`;
}
