/** Checks the live heart scenario's answer against its known board position. */
export function heartReplyProblem(reply: string, objectCount: number, calls: readonly { tool: string; status: number }[] = []): string | undefined {
  const unavailable = /(?:could(?:n['’]t| not)|can(?:not|['’]t)|unable to|unavailable|failed|failure|no access)/i;
  if ((unavailable.test(reply) && /view|picture|board|tool|render|connection|mcp/i.test(reply)) || /\b(?:svg|source)\b/i.test(reply)) {
    return 'The agent did not view the picture with the board tool.';
  }
  if (!calls.some(call => call.tool === 'view_object' && call.status === 200)) return 'No successful view_object call was recorded.';
  const match = reply.match(/x\s*=\s*(-?\d+(?:\.\d+)?)\s*,\s*y\s*=\s*(-?\d+(?:\.\d+)?)/i);
  if (!match) return `no position in answer: ${reply.slice(0, 200)}`;
  const x = Number(match[1]), y = Number(match[2]);
  return x >= 360 && x <= 400 && y >= 274 && y <= 316 && objectCount === 1 ? undefined : `position misses the heart: (${x}, ${y})`;
}

/** A rejected answer is a failure even if another CLI invocation would hit a usage limit. */
export function liveOutcome(failure: { code?: string; detail?: string } | undefined, limitReached: () => boolean) {
  if (!failure) return { status: 'pass', code: 'ok', detail: '' };
  if (failure.code !== 'unexpected_result' && limitReached()) return { status: 'skip', code: 'limit_reached', detail: failure.detail ?? '' };
  return { status: 'fail', code: failure.code ?? 'unexpected_result', detail: failure.detail ?? '' };
}
