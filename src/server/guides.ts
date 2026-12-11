import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { ignoreInFrames } from './agent-secret.ts';

/** A guide an agent opens only when the work calls for it: shown by `name` and one `description` line, read in full on demand. */
export type Guide = { name: string; description: string };

/** The guides shipped with FRAMES, one `<name>/SKILL.md` each. The same path serves `src` and the built `dist`. */
export const guidesSource = fileURLToPath(new URL('../../src/server/guides/', import.meta.url));

const namePattern = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Splits a skill file into its `name` and `description` frontmatter and its body. Anything else is not a guide. */
function parse(text: string, folder: string): (Guide & { content: string }) | undefined {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text);
  if (!match) return;
  const [, frontmatter = '', body = ''] = match;
  const field = (key: string) => new RegExp(`^${key}:[ \t]*(.+?)[ \t]*$`, 'm').exec(frontmatter)?.[1];
  const name = field('name'), description = field('description');
  if (!name || !description || name !== folder) return;
  return { name, description, content: body.trim() };
}

async function load(name: string, source: string) {
  if (!namePattern.test(name)) return;
  const text = await readFile(join(source, name, 'SKILL.md'), 'utf8').catch(() => undefined);
  return text === undefined ? undefined : parse(text, name);
}

/** Every guide in `source`, by name. */
export async function listGuides(source = guidesSource): Promise<Guide[]> {
  const entries = await readdir(source, { withFileTypes: true }).catch(() => []);
  const guides = await Promise.all(entries.filter(entry => entry.isDirectory()).map(entry => load(entry.name, source)));
  return guides.flatMap(guide => guide ? [{ name: guide.name, description: guide.description }] : []).sort((a, b) => a.name.localeCompare(b.name));
}

/** One guide's name, description and body, or nothing when there is none by that name. */
export async function readGuide(name: string, source = guidesSource) {
  return load(name, source);
}

/** Where `installGuides` puts the guides: a Claude Code plugin folder whose `skills` folder is also the root Codex scans. */
export type GuideFolders = { plugin: string; skills: string };
export const guideLocations = (project: string): GuideFolders => {
  const plugin = join(project, '.frames', 'guides');
  return { plugin, skills: join(plugin, 'skills') };
};

/**
 * Copies the guides into the project's `.frames` folder, which is FRAMES's own: as skills for Claude Code and Codex,
 * with an AGENTS.md there that points to them. Replaces earlier copies and never touches the project's own instruction files.
 */
export async function installGuides(project: string, source = guidesSource) {
  const guides = await listGuides(source);
  const { plugin, skills } = guideLocations(project);
  await ignoreInFrames(join(project, '.frames'), ['guides/', 'AGENTS.md']);
  // Keep the folders still shipped in place, so an agent reading during a restart never finds a gap.
  const kept = new Set(guides.map(guide => guide.name));
  for (const entry of await readdir(skills).catch(() => [])) if (!kept.has(entry)) await rm(join(skills, entry), { recursive: true, force: true });
  for (const { name } of guides) {
    await mkdir(join(skills, name), { recursive: true });
    await writeFile(join(skills, name, 'SKILL.md'), await readFile(join(source, name, 'SKILL.md')));
  }
  await mkdir(join(plugin, '.claude-plugin'), { recursive: true });
  await writeFile(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'frames-guides', version: '1.0.0', description: 'FRAMES board guides' }, null, 2) + '\n');
  await writeFile(join(project, '.frames', 'AGENTS.md'), [
    '# FRAMES guides',
    '',
    'Open a guide only when the work calls for it. Each is a skill in `guides/skills/<name>/SKILL.md`, and the FRAMES board tools open the same text with `read_guide`.',
    '',
    ...guides.map(guide => `- ${guide.name}: ${guide.description}`),
    '',
  ].join('\n'));
}
