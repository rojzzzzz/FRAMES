import { expect, test } from 'vitest';
import { allowedConnectors, narrowGuests, readConnectorChoice, type Connector, type ConnectorPolicy } from '../src/domain/connectors';

const docs: Connector = { id: 'https://docs.example/mcp', name: 'Google Docs', available: true };
const drive: Connector = { id: 'https://drive.example/mcp', name: 'Google Drive', available: true };
const monid: Connector = { id: 'https://monid.example/mcp', name: 'Monid MCP', available: false };
const found = [docs, drive, monid];
const off = { mode: 'off', ids: [] } as const;
const policy = (host: ConnectorPolicy['host'], guests: ConnectorPolicy['guests'] = off): ConnectorPolicy => ({ host, guests });

test('with both switches off, nobody may use a connector', () => {
  expect(allowedConnectors(policy(off), found, 'host')).toEqual([]);
  expect(allowedConnectors(policy(off), found, 'guest')).toEqual([]);
});

test('All lets the host use every connector that is available, and never one that needs signing in', () => {
  expect(allowedConnectors(policy({ mode: 'all', ids: [] }), found, 'host')).toEqual([docs, drive]);
});

test('Choose lets the host use only the ticked connectors that are available', () => {
  expect(allowedConnectors(policy({ mode: 'choose', ids: [docs.id, monid.id, 'https://gone.example/mcp'] }), found, 'host')).toEqual([docs]);
});

test('guests get nothing while their switch is off, whatever the host allows', () => {
  expect(allowedConnectors(policy({ mode: 'all', ids: [] }, off), found, 'guest')).toEqual([]);
});

test('guest All means every connector the host allows, and guest Choose never goes beyond it', () => {
  const chosen = { mode: 'choose', ids: [docs.id] } as const;
  expect(allowedConnectors(policy(chosen, { mode: 'all', ids: [] }), found, 'guest')).toEqual([docs]);
  expect(allowedConnectors(policy(chosen, { mode: 'choose', ids: [docs.id, drive.id] }), found, 'guest')).toEqual([docs]);
  expect(allowedConnectors(policy({ mode: 'all', ids: [] }, { mode: 'choose', ids: [drive.id] }), found, 'guest')).toEqual([drive]);
  expect(allowedConnectors(policy(off, { mode: 'all', ids: [] }), found, 'guest')).toEqual([]);
});

test('when the host narrows the general switch, guest choices that are no longer allowed drop out', () => {
  expect(narrowGuests({ mode: 'choose', ids: [docs.id] }, { mode: 'choose', ids: [docs.id, drive.id] })).toEqual({ mode: 'choose', ids: [docs.id] });
  expect(narrowGuests({ mode: 'off', ids: [docs.id] }, { mode: 'all', ids: [] })).toEqual(off);
  expect(narrowGuests({ mode: 'all', ids: [] }, { mode: 'choose', ids: [docs.id, drive.id] })).toEqual({ mode: 'choose', ids: [docs.id, drive.id] });
  expect(narrowGuests({ mode: 'choose', ids: [docs.id] }, { mode: 'all', ids: [] })).toEqual({ mode: 'all', ids: [] });
});

test('a saved choice is read only when it names a mode and a list of connector ids', () => {
  expect(readConnectorChoice({ mode: 'choose', ids: ['a', 'a', 'b'] })).toEqual({ mode: 'choose', ids: ['a', 'b'] });
  expect(readConnectorChoice({ mode: 'all' })).toEqual({ mode: 'all', ids: [] });
  expect(readConnectorChoice({ mode: 'everything', ids: [] })).toBeUndefined();
  expect(readConnectorChoice({ mode: 'choose', ids: [1] })).toBeUndefined();
  expect(readConnectorChoice({ mode: 'choose', ids: ['x'.repeat(501)] })).toBeUndefined();
  expect(readConnectorChoice('off')).toBeUndefined();
});
