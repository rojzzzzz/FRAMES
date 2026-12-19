import { HTML_TYPE, MARKDOWN_TYPE, shapeKind, type BoardObject } from './board.ts';

/** What the mini button on an object can ask an agent to do. */
export type ObjectAction = 'shorten' | 'research' | 'draw' | 'translate' | 'explain';
export const ACTION_LABELS: Readonly<Record<ObjectAction, string>> = { shorten: 'Shorten', research: 'Research', draw: 'Draw', translate: 'Translate', explain: 'Explain' };
/** What an agent is doing while its run for each option works, before it reports anything more specific. */
export const ACTION_PROGRESS: Readonly<Record<ObjectAction, string>> = { shorten: 'Shortening…', research: 'Researching…', draw: 'Drawing…', translate: 'Translating…', explain: 'Explaining…' };
/** The languages Translate offers; the first is the default until a person picks another. */
export const LANGUAGES: readonly string[] = ['Spanish', 'French', 'Portuguese', 'German', 'Italian', 'English', 'Chinese', 'Japanese'];
/** Shorter text than this has little to cut. */
const SHORTEN_MIN = 60;
const hasWords = (text: string) => /[\p{L}\p{N}]/u.test(text);

/**
 * The options for an object, in the order the bar shows them; none when nothing fits.
 * An object's kind decides: text kinds offer all five (Shorten only for text worth shortening), a table and a picture are read
 * but never rewritten, a sticker or a drawing is drawn from or explained, and a Markdown document alone is shortened in place.
 */
export function actionsFor(object: Pick<BoardObject, 'type' | 'content'>, mediaType?: string): ObjectAction[] {
  const text = object.content.text;
  switch (object.type) {
    case 'note': case 'text': case 'shape': {
      if (!hasWords(text)) return [];
      if (object.type === 'shape' && shapeKind(object) === 'table') return ['research', 'translate', 'explain'];
      return [...text.trim().length >= SHORTEN_MIN ? ['shorten' as const] : [], 'research', 'draw', 'translate', 'explain'];
    }
    case 'image': return ['research', 'translate', 'explain'];
    case 'sticker': case 'stroke': return ['draw', 'explain'];
    case 'section': return hasWords(text) ? ['research', 'explain'] : ['explain'];
    case 'group': return ['explain'];
    case 'document': return mediaType === MARKDOWN_TYPE ? ['shorten', 'research', 'translate', 'explain'] : mediaType === HTML_TYPE ? ['translate', 'explain'] : ['explain'];
    case 'link': return ['research', 'explain'];
    default: return [];
  }
}

/** Where a result goes and what stays, written into the message because the agent's standing rules edit the origin by default. */
const BESIDE = 'in free space beside it';
const WORDING: Readonly<Record<ObjectAction, (language: string) => string>> = {
  shorten: () => 'Shorten this in place',
  research: () => `Research this and add a note with what you find, ${BESIDE}`,
  draw: () => `Draw a picture of this and add it ${BESIDE}`,
  translate: language => `Translate this to ${language} and add it as a note ${BESIDE}`,
  explain: () => `Explain this in plain words, in a short note ${BESIDE}`,
};

/** The ordinary mention the button sends in the object's discussion. */
export function requestText(agent: string, action: ObjectAction, language?: string): string {
  if (action === 'translate' && !language) throw new Error('Translate needs a language.');
  return `@${agent} ${WORDING[action](language ?? '')}`;
}

/** The option and agent a message was written by the button for, or undefined for any other message. */
export function actionRequest(text: string, agents: readonly string[]): { agent: string; action: ObjectAction; language?: string } | undefined {
  for (const agent of agents) {
    for (const action of Object.keys(ACTION_LABELS) as ObjectAction[]) {
      if (action !== 'translate') { if (text === requestText(agent, action)) return { agent, action }; continue; }
      const language = LANGUAGES.find(name => text === requestText(agent, action, name));
      if (language) return { agent, action, language };
    }
  }
  return undefined;
}
