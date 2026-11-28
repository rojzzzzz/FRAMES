# F18 — Recover saved boards and interrupted agent work after restart

Published: [#18](https://github.com/rojzzzzz/FRAMES/issues/18).

**GitHub label:** ready-for-agent. Work starts only when the blocking issues are resolved.

## What to build

Recover the last confirmed persisted board after host or process interruption and make the state of interrupted agent requests truthful. Resume supported sessions without replaying uncertain external work automatically.

## Acceptance criteria

- [ ] Interrupt board and asset writes, restart the service, and reopen the last confirmed persisted revision without corrupted content or references to incomplete assets.
- [ ] Recovery records, visible revision history, and native agent transcripts have distinct responsibilities and do not overwrite one another.
- [ ] Dedicated board/agent bindings reconnect or resume using supported Claude Code and Codex mechanisms when native session data remains available.
- [ ] Interrupted, queued, and completed tasks remain distinguishable; recovery does not present uncertain work as completed or dispatch accepted requests twice.
- [ ] When automatic continuation cannot be established safely, expose the interrupted state and preserve available progress rather than automatically repeating project-changing tool effects.
- [ ] Recoverable metadata and original asset integrity survive restart; credentials and sharing secrets remain outside portable board content.
- [ ] Fault-injection tests use the running server and public interfaces, with focused live checks for both runtime integrations.

## Blocked by

- [F12 — Connect Claude Code without changing its tools or permissions](12-connect-claude-code.md)
- [F13 — Connect Codex without changing its tools or permissions](13-connect-codex.md)
- [F14 — Preserve newer human work when agent results arrive late](14-preserve-human-edits-from-stale-agents.md)

## Scope boundaries

No always-on availability is promised while the host is off, and no exactly-once guarantee is asserted for arbitrary external tool effects.

## PRD coverage

[FRAMES v1 PRD](../../../PRD.md), user stories 8, 21, 28, 33, 35, 44, 45, 49, 50. Story references identify relevant scope and validation; they do not claim that this draft or a technical proof completes the production feature.

