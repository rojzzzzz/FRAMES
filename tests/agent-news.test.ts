import { expect, it } from 'vitest';
import { heardAgents, onAgentsChange } from '../src/client/agent-news';

it('tells each listener when what the board poll says about agents changes, and only then', () => {
  const heard: number[] = [];
  const stop = onAgentsChange(() => heard.push(heard.length));
  heardAgents('%7B%22agents%22%3A%5B%5D%7D');
  heardAgents('%7B%22agents%22%3A%5B%5D%7D');
  heardAgents(null);
  heardAgents(null);
  expect(heard).toEqual([0, 1]);
  stop();
  heardAgents('%7B%7D');
  expect(heard).toEqual([0, 1]);
});
