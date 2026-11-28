# F07 — Join and edit through a Tailscale Funnel link

Published: [#7](https://github.com/rojzzzzz/FRAMES/issues/7).

**GitHub label:** ready-for-agent. Work starts only when the blocking issues are resolved.

## What to build

Give the host a browser-usable public board link through Tailscale Funnel as part of the one-command Windows workflow. A teammate on another network must be able to join and edit immediately.

## Acceptance criteria

- [ ] After one-time host-side setup, normal startup exposes the running board through Funnel and makes its sharing link available to copy.
- [ ] A remote browser joins and edits without a Tailscale installation, account creation, or approval step.
- [ ] Validate the chosen live collaboration transport through the actual Funnel path, including reconnect and long-running connections.
- [ ] An unmet host prerequisite produces a specific actionable startup result without pretending the board is publicly reachable.
- [ ] When the PC sleeps, disconnects, or stops the server, the remote client shows loss of connection; it can recover when the service returns.
- [ ] Verify that opening the public link grants board participation without exposing an unrelated general-purpose host file browser.

## Blocked by

- [F06 — Edit one board together with persistent participant attribution](06-collaborate-with-attribution.md)

## Scope boundaries

Funnel is the initial sharing route, not a cloud replica. Agent invocation through the link is integrated after the agent issues and Q13 gate are complete.

## PRD coverage

[FRAMES v1 PRD](../../../PRD.md), user stories 3, 4, 5, 8, 12. Story references identify relevant scope and validation; they do not claim that this draft or a technical proof completes the production feature.

