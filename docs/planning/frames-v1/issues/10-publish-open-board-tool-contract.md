# F10 — Let an independent agent client read and edit the board

Published: [#10](https://github.com/rojzzzzz/FRAMES/issues/10).

**GitHub label:** ready-for-agent. Work starts only when the blocking issues are resolved.

## What to build

Expose a documented provider-independent tool contract and prove it with an independently runnable deterministic client. Its structured edits and artifacts must appear in the browser through the same document rules as human edits.

## Acceptance criteria

- [ ] The client can discover the intended board, inspect stable object/artifact identities, and create or change supported whiteboard content.
- [ ] An external tool call can publish a diagram and attach an image or Markdown document, with the result readable in the browser.
- [ ] Mutations pass through the authoritative document path, carry stable request/task attribution and revision information, and preserve unrelated or unfamiliar data.
- [ ] Documentation covers tool capabilities, error responses, identities, mutation preconditions, and artifact handling without a dependency on a model provider.
- [ ] The same interface can be exercised by a third adapter/client without changing the board schema or adding an inference service.
- [ ] Public-interface-to-browser tests cover successful edits, invalid operations, artifact access, and consistent attribution.
- [ ] The tool connection does not alter native agent tools, accounts, or permission settings.

## Blocked by

- [F09 — Read and download Markdown documents on the shared canvas](09-read-and-download-canvas-documents.md)

## Scope boundaries

Choose and record the transport using the implementation evidence; MCP is a candidate, not a pre-approved requirement. Reading tools and receiving incoming instructions remain separate responsibilities. Use fixed test instructions and leave Q13 open.

## PRD coverage

[FRAMES v1 PRD](../../../PRD.md), user stories 19, 20, 24, 26, 27, 31, 38, 48, 52. Story references identify relevant scope and validation; they do not claim that this draft or a technical proof completes the production feature.

