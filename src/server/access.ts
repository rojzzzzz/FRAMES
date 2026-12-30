import { createHash, timingSafeEqual } from 'node:crypto';
import { MAX_ASSET_BYTES } from '../domain/board.ts';
import { maxAppStorageBytes } from '../domain/html-app.ts';
import { maxSharedBytes } from '../domain/shared-state.ts';
import { MAX_PARTICIPANT_IMAGE_BYTES } from '../domain/participant-icons.ts';
import { HOST_LINK_NEEDED } from '../domain/host-identity.ts';

/**
 * Who may call each address of the host. Every route is one line of ROUTES and `decide` is the only place that enforces it:
 * the handler in http.ts runs only for a call `decide` allowed. A call that matches no line is refused with 404.
 *
 * Callers:
 *  - the host: a browser using the local address with this start's host credential.
 *  - a host link: the local address with a one-time code from such a link, which it trades for the host credential.
 *  - a guest: a Share-link browser. It may read. It may write only with its cookie, and only once the host accepted it,
 *    except the writes that join (see `unjoined`).
 *  - an agent: the local address with the agent secret.
 *  - any other page in the host's browser: it reaches the local address but never sends our `X-Frames-Board` header.
 *  - a forwarded request: it came through the Share-link proxy, so it is a guest, whatever Host it names.
 */
export type RouteId =
  | 'host-session' | 'effects' | 'html-app-effect' | 'link-preview'
  | 'static' | 'host' | 'health' | 'me' | 'board' | 'commands' | 'assets-add' | 'asset' | 'html-app' | 'html-app-save' | 'html-app-shared' | 'html-app-shared-write'
  | 'export' | 'marks-read' | 'marks-add' | 'task-progress' | 'settings' | 'settings-save' | 'settings-other' | 'check' | 'check-other' | 'connectors' | 'connectors-other'
  | 'debates' | 'debate-act' | 'members' | 'members-remove'
  | 'agent-tools' | 'agent-call' | 'agent-tasks' | 'agent-other';

export interface Route {
  id: RouteId;
  /** An HTTP method, or '*' for any other method on the path. */
  method: string;
  /** An exact path, or a pattern whose groups the handler reads. */
  path: string | RegExp;
  /**
   * anyone: host and guests alike, with or without joining, for reads; writes also pass the guest rules.
   * member: needs a browser identity (the cookie), else the route does not exist for the caller.
   * host: the local address with the host credential.
   * agent: the local address with the agent secret.
   * link: the local address with the unused code of a host link.
   */
  who: 'anyone' | 'member' | 'host' | 'agent' | 'link';
  /**
   * Which calls count as coming from the board page; the rest are refused with `refusal`.
   * 'origin+header': Origin and X-Frames-Board must both be ours.
   * 'origin?+header': X-Frames-Board must be ours; Origin must be ours when sent (a same-origin GET sends none).
   * 'origin?': Origin must be ours when sent.
   * Left out: any page or script may call.
   */
  fromBoard?: 'origin+header' | 'origin?+header' | 'origin?';
  refusal?: string;
  /** What a caller who is not the host is told, on a route for the host only. */
  notHost?: string;
  /** The most bytes of request body the handler reads; a larger one answers 413. */
  body?: number;
  /** A guest the host has not accepted yet may still call this: 'any' send, or only 'images' (the join menu's icon). */
  unjoined?: 'any' | 'images';
  /** The lower limit on a body from a guest the host has not accepted yet. */
  unjoinedBody?: number;
}

const CHANGES = 'Changes must come from this board.';
const CHECKS = 'Checks must come from this board.';
const FILES = 'Files must come from this board.';
const REMOVE_HOST = 'Only the host can remove past members.';
const MB = 1_000_000;

/** First match wins, so an exact method comes before its '*' line. A route not listed here does not exist. */
export const ROUTES: readonly Route[] = [
  // The board page trades the code in a host link for the credential it then sends with every call.
  { id: 'host-session',   method: 'POST', path: '/api/host-session',                              who: 'link', fromBoard: 'origin?', refusal: HOST_LINK_NEEDED },
  { id: 'effects', method: 'POST', path: '/api/effects', who: 'anyone', fromBoard: 'origin+header', refusal: CHANGES, body: 1024 },
  { id: 'html-app-effect', method: 'POST', path: /^\/api\/html-apps\/([a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127})\/(\d+)\/([0-9a-f]{64})\/effect$/, who: 'anyone', fromBoard: 'origin+header', refusal: CHANGES, body: 1024 },
  // The host fetches a link's preview for a collaborator who is adding it, so a guest who has not joined cannot make it fetch.
  { id: 'link-preview',   method: 'POST', path: '/api/link-preview',                              who: 'anyone', fromBoard: 'origin+header', refusal: CHANGES, body: 4096 },
  // The board page and its files.
  { id: 'static',         method: 'GET',  path: /^\/(?!api\/)/,                                   who: 'anyone' },
  { id: 'host',           method: 'GET',  path: '/api/host',                                      who: 'anyone' },
  { id: 'health',         method: 'GET',  path: '/api/health',                                    who: 'host', notHost: 'Only the host can read the host log.', fromBoard: 'origin?', refusal: 'The host log is for the host only.' },
  { id: 'me',             method: 'GET',  path: '/api/me',                                        who: 'anyone' },
  { id: 'board',          method: 'GET',  path: '/api/board',                                     who: 'anyone' },
  // The board and its files as one .frames archive, for the host to keep or move.
  { id: 'export',         method: 'GET',  path: '/api/export',                                    who: 'host', notHost: 'Only the host can export the board.', fromBoard: 'origin?', refusal: 'The archive is for the host only.' },
  { id: 'task-progress',  method: 'GET',  path: '/api/agent-task-progress',                       who: 'anyone' },
  // Saving. Joining is a save: a guest names themselves with a command and may attach an icon image first.
  { id: 'commands',       method: 'POST', path: '/api/commands',                                  who: 'anyone', fromBoard: 'origin?', refusal: CHANGES, body: 4 * MB, unjoined: 'any' },
  { id: 'assets-add',     method: 'POST', path: '/api/assets',                                    who: 'anyone', fromBoard: 'origin?', refusal: FILES, body: MAX_ASSET_BYTES, unjoined: 'images', unjoinedBody: MAX_PARTICIPANT_IMAGE_BYTES },
  { id: 'asset',          method: 'GET',  path: /^\/api\/assets\/([0-9a-f]{64})(\/preview)?$/,    who: 'anyone' },
  // What each browser marks for itself: the messages it cleared and the mentions it read.
  { id: 'marks-read',     method: 'GET',  path: /^\/api\/(?:cleared|read-mentions)$/,             who: 'anyone' },
  { id: 'marks-add',      method: 'POST', path: /^\/api\/(?:cleared|read-mentions)$/,             who: 'anyone', fromBoard: 'origin+header', refusal: CHANGES, body: 4 * MB },
  // An HTML card's page and its personal state belong to the browser that opens it. A guest who has not joined may run the card, to read what it shares.
  { id: 'html-app',       method: 'GET',  path: /^\/api\/html-apps\/([a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127})\/(\d+)\/([0-9a-f]{64})$/, who: 'anyone' },
  { id: 'html-app-save',  method: 'PUT',  path: /^\/api\/html-apps\/([a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127})\/(\d+)\/([0-9a-f]{64})$/, who: 'member', fromBoard: 'origin+header', refusal: CHANGES, body: maxAppStorageBytes },
  // What everyone running a card shares: read by anyone, written by joined collaborators from the board page.
  { id: 'html-app-shared',       method: 'GET',  path: /^\/api\/html-apps\/([a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127})\/(\d+)\/([0-9a-f]{64})\/shared$/, who: 'anyone' },
  { id: 'html-app-shared-write', method: 'POST', path: /^\/api\/html-apps\/([a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127})\/(\d+)\/([0-9a-f]{64})\/shared$/, who: 'anyone', fromBoard: 'origin+header', refusal: CHANGES, body: maxSharedBytes + 4096 },
  // Debates: anyone may read them; a vote, the end of the vote and a stop come from the board page, and the host checks who sent them.
  { id: 'debates',        method: 'GET',  path: '/api/debates',                                   who: 'anyone' },
  { id: 'debate-act',     method: 'POST', path: /^\/api\/debates\/([a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127})\/(vote|end|stop)$/, who: 'anyone', fromBoard: 'origin+header', refusal: CHANGES, body: 1024 },
  // Managing agents starts processes and changes what runs, so only the host's board page may.
  { id: 'settings',       method: 'GET',  path: '/api/agent-settings',                            who: 'host' },
  { id: 'settings-save',  method: 'PUT',  path: '/api/agent-settings',                            who: 'host', fromBoard: 'origin+header', refusal: CHANGES, body: 64_000 },
  { id: 'settings-other', method: '*',    path: '/api/agent-settings',                            who: 'host', fromBoard: 'origin+header', refusal: CHANGES },
  { id: 'check',          method: 'GET',  path: '/api/agent-settings/check',                      who: 'host', fromBoard: 'origin?+header', refusal: CHECKS },
  { id: 'check-other',    method: '*',    path: '/api/agent-settings/check',                      who: 'host', fromBoard: 'origin?+header', refusal: CHECKS },
  { id: 'connectors',     method: 'GET',  path: '/api/agent-settings/connectors',                 who: 'host', fromBoard: 'origin?+header', refusal: CHECKS },
  { id: 'connectors-other', method: '*',   path: '/api/agent-settings/connectors',                 who: 'host', fromBoard: 'origin?+header', refusal: CHECKS },
  // The member list with who is connected, and removing past members from it: the Host is the board's only moderator (ADR 0010).
  { id: 'members',        method: 'GET',  path: '/api/members',                                   who: 'host', notHost: REMOVE_HOST, fromBoard: 'origin?+header', refusal: CHANGES },
  { id: 'members-remove', method: 'POST', path: '/api/members/remove',                            who: 'host', notHost: REMOVE_HOST, fromBoard: 'origin+header', refusal: CHANGES, body: MB },
  // Agent tools: the local address and the agent secret, nothing else.
  { id: 'agent-tools',    method: 'GET',  path: '/api/agent/tools',                               who: 'agent' },
  { id: 'agent-call',     method: 'POST', path: '/api/agent/call',                                who: 'agent', body: 2 * MB },
  { id: 'agent-tasks',    method: 'POST', path: '/api/agent/tasks',                               who: 'agent', body: 2 * MB },
  { id: 'agent-other',    method: '*',    path: /^\/api\/agent\//,                                who: 'agent' },
];

export interface Refusal { status: number; body: unknown }
export interface Allowed { route: Route; match: RegExpMatchArray | null }

/** What the request says about itself. */
export interface Call {
  method: string;
  pathname: string;
  /** The Origin and X-Frames-Board headers, and the content type, as sent. */
  origin?: string | undefined;
  boardHeader?: string | undefined;
  contentType?: string | undefined;
  /** The address of this host that the caller used, and the board it serves. */
  ownOrigin: string;
  boardId: string;
}

/** What the host knows about whoever sends the request. */
export interface Caller {
  /** It came through the Share link, so it is a guest. */
  remote: boolean;
  /** It authenticated as the host. */
  host: boolean;
  /** The participant its cookie names; none without a valid cookie. */
  participantId?: string | undefined;
  /** The host accepted this participant (the host always is). */
  joined: boolean;
  /** It sent the agent secret. */
  agent: boolean;
  /** It sent the code of a host link not used before. */
  link: boolean;
}

/** Whether an `Authorization` header carries the agent secret. Without a secret, no agent call is accepted. */
export function authorizedAgent(header: string | undefined, secret: string | undefined) {
  return header?.startsWith('Bearer ') ? credentialMatches(header.slice(7), secret) : false;
}

export function credentialMatches(value: string | undefined, secret: string | undefined) {
  if (!secret || !value) return false;
  return timingSafeEqual(createHash('sha256').update(value).digest(), createHash('sha256').update(secret).digest());
}

/**
 * Whether a request is the host's or a guest's, and the address it used. Share-link guests arrive through the Funnel proxy,
 * which always adds forwarding headers and passes their Host through, so a guest who rewrites Host to the local address is
 * still remote. Only the exact local address is eligible for host access.
 */
export function whereFrom(headers: { host?: string | undefined; 'x-forwarded-for'?: string | string[] | undefined; forwarded?: string | undefined }, localOrigin: string, publicOrigin?: string): { remote: boolean; origin: string } | Refusal {
  const forwarded = headers['x-forwarded-for'] !== undefined || headers.forwarded !== undefined;
  const remote = forwarded || Boolean(publicOrigin && headers.host === new URL(publicOrigin).host);
  if (remote && !publicOrigin) return { status: 403, body: { error: 'This board is not shared.' } };
  if (!remote && `http://${headers.host}` !== localOrigin) return { status: 403, body: { error: 'Use the FRAMES address shown in your terminal.' } };
  return { remote, origin: remote ? publicOrigin! : localOrigin };
}

/** The route a call is for, with what its path pattern captured. */
function find({ method, pathname }: Pick<Call, 'method' | 'pathname'>): Allowed | undefined {
  for (const route of ROUTES) {
    if (route.method !== '*' && route.method !== method) continue;
    if (typeof route.path === 'string') { if (route.path === pathname) return { route, match: null }; continue; }
    const match = pathname.match(route.path);
    if (match) return { route, match };
  }
}

/** Whether a command a guest not yet on the board sends only sets their own name, icon or file. */
const isJoining = (command: { type?: string; participantId?: string } | null, participantId: string | undefined) =>
  command?.type === 'asset' || ((command?.type === 'rename' || command?.type === 'icon') && command.participantId === participantId);

/** The save that joins: a guest not yet on the board may send nothing else, and must name themselves. */
export function joinRefusal(commands: ({ type?: string; participantId?: string } | null)[], participantId: string | undefined): Refusal | undefined {
  // One file at most, the icon: checking a save holds each file it names, so a repeated one would fill the host's memory.
  const files = commands.filter(command => command?.type === 'asset').length;
  if (files <= 1 && commands.some(command => command?.type === 'rename') && commands.every(command => isJoining(command, participantId))) return undefined;
  return { status: 403, body: { error: 'Join the board before making changes.' } };
}

/**
 * The one place a call is allowed or refused: the route it is for, who may call it, the guest rules, and where it came from.
 * It answers a Refusal, or the Allowed route for the handler to run.
 */
export function decide(call: Call, caller: Caller): Refusal | Allowed {
  const found = find(call);
  const route = found?.route;
  const refuse = (status: number, error: unknown): Refusal => ({ status, body: { error } });
  if (route?.who === 'agent') {
    if (caller.remote) return refuse(403, 'Agent tools are available only on the local address.');
    if (!caller.agent) return refuse(401, { code: 'unauthorized', message: 'Use the current agent secret in .frames/agent-secret.' });
    if (route.id === 'agent-tasks' && !caller.host) return refuse(403, { code: 'host_required', message: 'Only the host can dispatch agent tasks directly.' });
  }
  if (route?.who === 'link' && !caller.link) return refuse(403, HOST_LINK_NEEDED);
  if (route?.who === 'host' && !caller.host) return refuse(403, route.notHost ?? 'Only the host can manage agents.');
  const writes = call.method !== 'GET' && call.method !== 'HEAD';
  if (route && !caller.remote && !caller.host && route.who !== 'agent' && route.who !== 'link' && writes) return refuse(403, HOST_LINK_NEEDED);
  // A Share-link browser without its cookie has no identity, so it can read but never write.
  if (caller.remote && !caller.participantId && writes) return refuse(403, 'Enable cookies in your browser to join this board.');
  // The cookie comes with the page, before a guest has chosen a name. Until the host accepts them, the only writes allowed are the join itself.
  if (caller.remote && !caller.joined && writes) {
    const joining = route?.unjoined === 'any' || (route?.unjoined === 'images' && String(call.contentType).startsWith('image/'));
    if (!joining) return refuse(403, 'Join the board before making changes.');
  }
  if (!found) return refuse(404, 'Not found.');
  if (route!.who === 'member' && !caller.participantId) return refuse(404, 'Not found.');
  const sent = route!.fromBoard;
  const strangerOrigin = sent === 'origin?' ? Boolean(call.origin) && call.origin !== call.ownOrigin
    : sent === 'origin?+header' ? call.origin !== undefined && call.origin !== call.ownOrigin
    : call.origin !== call.ownOrigin;
  const strangerBoard = sent === 'origin+header' || sent === 'origin?+header' ? call.boardHeader !== call.boardId : false;
  if (sent && (strangerOrigin || strangerBoard)) return refuse(403, route!.refusal);
  return found;
}
