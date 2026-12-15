import { isRecord } from './validation.ts';

/** A connector an agent has: the account tools it can load, such as Google Docs. `id` is stable (its address); `name` is what the host reads. */
export type Connector = { id: string; name: string; available: boolean };
/** Off allows none, All allows every available connector, Choose allows the listed ones. */
export type ConnectorMode = 'off' | 'all' | 'choose';
export type ConnectorChoice = { mode: ConnectorMode; ids: readonly string[] };
/** The host's two switches for one agent: what its own requests may use, and what guests' requests may use. */
export type ConnectorPolicy = { host: ConnectorChoice; guests: ConnectorChoice };
export type Requester = 'host' | 'guest';

export const NO_CONNECTORS: ConnectorChoice = { mode: 'off', ids: [] };
const MAX_CONNECTORS = 200;
const MAX_ID_LENGTH = 500;

/** A saved or submitted choice, or undefined when it is not one. Repeated ids count once. */
export function readConnectorChoice(value: unknown): ConnectorChoice | undefined {
  if (!isRecord(value) || (value['mode'] !== 'off' && value['mode'] !== 'all' && value['mode'] !== 'choose')) return undefined;
  const ids = value['ids'] ?? [];
  if (!Array.isArray(ids) || ids.length > MAX_CONNECTORS || ids.some(id => typeof id !== 'string' || !id || id.length > MAX_ID_LENGTH)) return undefined;
  return { mode: value['mode'], ids: [...new Set(ids as string[])] };
}

/** The guests' choice once the general switch is what it is: they never keep more than the host allows. */
export function narrowGuests(general: ConnectorChoice, guests: ConnectorChoice): ConnectorChoice {
  if (general.mode === 'off') return NO_CONNECTORS;
  if (general.mode === 'choose' && guests.mode === 'choose') return { mode: 'choose', ids: guests.ids.filter(id => general.ids.includes(id)) };
  return guests;
}

const pick = (choice: ConnectorChoice, among: readonly Connector[]) =>
  choice.mode === 'off' ? [] : choice.mode === 'all' ? [...among] : among.filter(connector => choice.ids.includes(connector.id));

/** The connectors this agent may use for a request from the host or from a guest. A connector that is not available is never allowed. */
export function allowedConnectors(policy: ConnectorPolicy, found: readonly Connector[], requester: Requester): Connector[] {
  const host = pick(policy.host, found.filter(connector => connector.available));
  return requester === 'host' ? host : pick(policy.guests, host);
}

/**
 * What one request may use outside the board: the connectors it may load, and the ones the agent has that it may not.
 * Only a board whose host has connectors on gets one; a board with them off runs as lean as ever.
 */
export type ConnectorUse = { requester: Requester; allowed: Connector[]; denied: Connector[] };
