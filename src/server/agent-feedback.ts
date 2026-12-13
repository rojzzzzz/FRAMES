import type { AgentOutcome } from './agent-sessions.ts';
import { noRun, type AgentError, type AppliedSettings, type AskedSettings, type RateWindow, type RunLog } from './run-records.ts';

/** A short reason fit for a discussion. Native diagnostics may contain host paths and stacks. */
function reason(text: string | undefined) {
  return ((text ?? '').split(/\r?\n/).find(line => line.trim() && !/^\s*(?:at\s|Traceback\b|File ")/.test(line)) ?? '')
    .replace(/(?:[A-Za-z]:[\\/]|\\\\|\/(?:[^\s/]+\/)+)[^\s"']+/g, '[path]')
    .replace(/\b(?:sk|ghp|gho|ghs|ghu|xox[a-z])[-_][A-Za-z0-9_-]{8,}/g, '[hidden]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [hidden]')
    .replace(/\s+/g, ' ').trim().slice(0, 240);
}

/** Reports already sent to the run log, also used to explain this turn to the host. */
export class AgentFeedback {
  private asked: AskedSettings = {};
  private applied: AppliedSettings = {};
  private error: AgentError | undefined;
  private windows: RateWindow[] = [];
  readonly run: RunLog;

  constructor(run: RunLog = noRun) {
    this.run = {
      activity: kind => run.activity?.(kind),
      request: info => run.request(info), mark: moment => run.mark(moment),
      step: (kind, name, detail) => run.step(kind, name, detail), usage: usage => run.usage(usage),
      asked: settings => { Object.assign(this.asked, settings); run.asked(settings); },
      applied: settings => { Object.assign(this.applied, settings); run.applied(settings); },
      rateLimits: windows => { this.windows = windows; run.rateLimits(windows); },
      agentError: error => { this.error = error; run.agentError(error); },
    };
  }

  settingProblems(): Partial<Record<'model' | 'effort' | 'speed', string>> {
    const problems: Partial<Record<'model' | 'effort' | 'speed', string>> = {};
    if (this.asked.fast && !['fast', 'on', 'priority'].includes(this.applied.speed ?? '')) {
      const reasons: Record<string, string> = { sdk_opt_in_required: 'SDK opt-in required', extra_usage_disabled: 'extra usage disabled' };
      const why = this.applied.speedReason ? reasons[this.applied.speedReason] ?? reason(this.applied.speedReason.replace(/_/g, ' ')) : this.applied.speed ? 'agent reported ' + reason(this.applied.speed) : 'not reported';
      problems.speed = this.applied.speed ? `Fast was not applied: ${why}.` : 'Fast: not reported.';
    }
    if (this.asked.effort && this.applied.effort !== this.asked.effort) {
      problems.effort = this.applied.effort ? `Reasoning was not applied: agent reported ${reason(this.applied.effort)}.` : 'Reasoning: not reported.';
    }
    // Claude aliases resolve to versioned model names. Accept that family without implying an exact model match.
    if (this.asked.model && this.applied.model && this.asked.model !== this.applied.model
      && !['opus', 'sonnet', 'haiku'].some(alias => this.asked.model === alias && this.applied.model?.startsWith(`claude-${alias}-`))) {
      problems.model = `Model was not applied: agent reported ${reason(this.applied.model)}.`;
    }
    if (this.asked.model && !this.applied.model) problems.model = 'Model: not reported.';
    return problems;
  }

  result(outcome: AgentOutcome, product: string): AgentOutcome {
    if (outcome.status !== 'failed' || outcome.code !== 'runtime_error' || !this.error) return outcome;
    const words = reason(this.error.message);
    if (!words && !this.error.status && this.error.category !== 'usageLimitExceeded') return outcome;
    const usageLimited = this.error.category === 'usageLimitExceeded' || /hit your (?:usage )?limit/i.test(words);
    const limited = usageLimited || String(this.error.status) === '429';
    let explanation = usageLimited ? `${product} usage limit reached` : limited ? `${product} rate limit reached` : this.error.status ? `${product} API error ${reason(String(this.error.status))}` : `${product} could not complete the request`;
    const resets = this.windows.filter(window => (window.usedPercent ?? 0) >= 100 && Number.isFinite(window.resetsAt))
      .map(window => window.resetsAt!).sort((a, b) => b - a)[0];
    if (limited && resets && Number.isFinite(new Date(resets * 1000).getTime())) explanation += `, resets ${new Date(resets * 1000).toISOString()}`;
    else {
      // Older Codex sends only a local wall-clock time. Preserve it without inventing a timezone.
      const native = words.match(/try again at ([A-Za-z]{3}) (\d+)(?:st|nd|rd|th)?, \d{4} (\d+):(\d+) (AM|PM)/i);
      if (limited && native) explanation += `, resets ${native[2]} ${native[1]} ${String(Number(native[3]) % 12 + (native[5]?.toUpperCase() === 'PM' ? 12 : 0)).padStart(2, '0')}:${native[4]}`;
      else if (words) explanation += `: ${words}`;
      else explanation += '.';
    }
    return { ...outcome, explanation };
  }
}
