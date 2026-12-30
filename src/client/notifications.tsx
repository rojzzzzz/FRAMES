import type { Board } from '../domain/board';
import { mentionExcerpt, type MentionedMessage } from './discussion';
import { MessageText, when } from './discussion-panel';
import { Icon } from './icon';
import { ParticipantIcon } from './participant-icon';
import { usePopover } from './popover';

/** The bell for the top bar, counting unread mentions, and the list it opens below the bar. */
export function useNotificationsMenu({ board, me, mentions, onOpen }: { board: Board; me: string; mentions: MentionedMessage[]; onOpen: (mention: MentionedMessage) => void }) {
  const popover = usePopover();
  const unread = mentions.filter(mention => mention.unread).length;
  const trigger = <button {...popover.trigger} className="bar-button bar-bell" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}>
    <Icon name="bell"/>{unread > 0 && <span className="bar-badge" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}</button>;
  const list = <div {...popover.panel} className="bar-popover notifications" aria-label="Notifications">
    {mentions.length === 0 ? <p className="notifications-empty">No mentions yet</p> : <ul>{mentions.map(mention => {
      const { message } = mention, author = board.participants[message.authorId];
      return <li key={message.id}><button type="button" className="notification" data-unread={mention.unread || undefined} aria-description={mention.unread ? 'Unread' : undefined}
        onClick={() => { popover.close(); onOpen(mention); }}>
        <ParticipantIcon actor={author}/>
        <strong>{author?.name ?? 'Someone'}</strong>
        <time dateTime={message.createdAt}>{when(message.createdAt)}</time>
        <span className="notification-excerpt"><MessageText parts={mentionExcerpt(message, me, board)}/></span>
      </button></li>;
    })}</ul>}
  </div>;
  return { trigger, list, unread, show: popover.show };
}
