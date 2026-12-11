import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { heartReplyProblem, liveOutcome } from '../scripts/live-visual.ts';

it('accepts a position inside the pictured heart on an unchanged board', () => {
  expect(heartReplyProblem('x=380, y=291', 1, [{ tool: 'view_object', status: 200 }])).toBeUndefined();
});

it('fails a rejected completed answer without running another agent to probe its quota', () => {
  const quota = vi.fn(() => true);
  expect(liveOutcome({ code: 'unexpected_result', detail: 'The picture tool was unavailable.' }, quota)).toEqual({
    status: 'fail', code: 'unexpected_result', detail: 'The picture tool was unavailable.',
  });
  expect(quota).not.toHaveBeenCalled();
});

it('requires evidence that the agent successfully called the visual tool', () => {
  expect(heartReplyProblem('x=380, y=291', 1, [])).toBe('No successful view_object call was recorded.');
});

it('uses a small raster picture without text metadata as the live fixture', () => {
  const bytes = readFileSync(new URL('../scripts/fixtures/heart.png', import.meta.url));
  expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  expect(bytes.readUInt32BE(16)).toBe(200);
  expect(bytes.readUInt32BE(20)).toBe(160);
  const chunks: string[] = [];
  for (let offset = 8; offset < bytes.length; offset += bytes.readUInt32BE(offset) + 12) chunks.push(bytes.toString('ascii', offset + 4, offset + 8));
  expect(chunks.filter(type => ['tEXt', 'zTXt', 'iTXt'].includes(type))).toEqual([]);
});

it.each([
  "x=380, y=291. I couldn't view the rendered picture because the FRAMES board connection failed.",
  "x=380, y=291. The board's view_object tool is unavailable.",
  'x=380, y=291. I worked this out from the image SVG source instead.',
])('rejects a correct coordinate when the agent reports it did not see the picture: %s', reply => {
  expect(heartReplyProblem(reply, 1)).toBe('The agent did not view the picture with the board tool.');
});
