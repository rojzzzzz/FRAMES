# F12 — Connect Claude Code without changing its tools or permissions

Published: [#12](https://github.com/rojzzzzz/FRAMES/issues/12).

**GitHub label:** ready-for-agent. Work starts only when the blocking issues are resolved.

## What to build

Connect the host's installed and authenticated Claude Code to a dedicated board session. A fixed integration request must execute through its existing tools and publish a visible result using the open board interface.

## Acceptance criteria

- [ ] A documented Windows integration uses the host's existing Claude Code account and supported session mechanism rather than requiring a FRAMES model subscription.
- [ ] A fixed test request reaches the dedicated session, produces a board reply or artifact, and exposes progress and failures in the browser.
- [ ] Use focused live smoke tests as well as deterministic lifecycle tests; demonstrate that knowing a saved conversation ID alone is not mistaken for a working instruction-delivery connection.
- [ ] Claude Code retains its native tools, configuration, and permission policy. FRAMES does not turn a denied operation into an approved one.
- [ ] An explicit permitted project-file change works in a disposable fixture; a discussion-only scenario produces board content without implying a file-change request.
- [ ] Session resume, unavailable runtime, and permission-interaction behavior are documented and verified at the public interface.
- [ ] Fixed payloads are used for integration proof; automatic contextual mentions belong to F16, which implements [ADR 0003](../../../adr/0003-agent-context-selection.md).

## Blocked by

- [F11 — Run queued tasks in dedicated board-and-agent sessions](11-queue-dedicated-agent-sessions.md)

## Scope boundaries

Do not attach arbitrary pre-existing terminal conversations, implement new model tools, or claim that setting the working directory is filesystem isolation.

## PRD coverage

[FRAMES v1 PRD](../../../PRD.md), user stories 18, 21, 24, 25, 26, 27, 28, 29, 30, 31. Story references identify relevant scope and validation; they do not claim that this draft or a technical proof completes the production feature.

