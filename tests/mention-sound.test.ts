import { describe, expect, it } from 'vitest';
import { hasNewMentionFor } from '../src/client/mention-sound';
import type { Board, Message } from '../src/domain/board';

type Discussions = Pick<Board, 'discussions'>;
const message = (id: string, authorId: string, mentions: string[]): Message => ({ id, text: `@someone ${id}`, mentions, authorId, createdAt: '2026-12-05T00:00:00.000Z' });
const board = (...messages: Message[]): Discussions => ({
  discussions: [{ id: 'board-chat', origin: { objectId: null }, createdBy: 'ana', createdAt: '2026-12-05T00:00:00.000Z', messages }] as Board['discussions'],
});

describe('a mention sound plays only for a new mention addressed to me by someone else', () => {
  const earlier = message('m1', 'ana', ['me']);

  it('plays for a new message from someone else that mentions me', () => {
    expect(hasNewMentionFor('me', board(earlier), board(earlier, message('m2', 'ana', ['me'])))).toBe(true);
  });

  it('plays for a mention that starts a new discussion', () => {
    const started = { discussions: [...board(earlier).discussions, { id: 'note-chat', origin: { objectId: 'note' }, createdBy: 'luis', createdAt: '2026-12-05T00:00:00.000Z', messages: [message('m3', 'luis', ['ana', 'me'])] }] } as Discussions;
    expect(hasNewMentionFor('me', board(earlier), started)).toBe(true);
  });

  it('stays quiet for mentions already on the board when it loads', () => {
    expect(hasNewMentionFor('me', null, board(earlier))).toBe(false);
  });

  it('stays quiet for a mention it has already seen', () => {
    expect(hasNewMentionFor('me', board(earlier), board(earlier))).toBe(false);
  });

  it('stays quiet for my own messages, saved or still being sent', () => {
    expect(hasNewMentionFor('me', board(earlier), board(earlier, message('m2', 'me', ['me'])))).toBe(false);
    expect(hasNewMentionFor('me', board(earlier), board(earlier, message('m2', '', ['me'])))).toBe(false);
  });

  it('stays quiet for a new message that mentions someone else or no one', () => {
    expect(hasNewMentionFor('me', board(earlier), board(earlier, message('m2', 'ana', ['luis']), message('m3', 'ana', [])))).toBe(false);
  });
});
