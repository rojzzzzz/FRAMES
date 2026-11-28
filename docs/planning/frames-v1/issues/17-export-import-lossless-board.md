# F17 — Move a complete board using a portable .frames archive

Published: [#17](https://github.com/rojzzzzz/FRAMES/issues/17).

**GitHub label:** ready-for-agent. Work starts only when the blocking issues are resolved.

## What to build

Let a project owner export a consistent board snapshot and its assets as one .frames archive, then import it under a different project location without losing meaningful information or requiring the original host's accounts.

## Acceptance criteria

- [ ] The working representation and archive use the same documented, versioned logical schema with stable identities and package-relative asset references.
- [ ] Export includes text and Markdown source, object structure/layout/styles, groups and bound connectors, original assets, conversations, citations, authors/editors, timestamps, task attribution, revision information, and extension metadata.
- [ ] Reopening the working board and importing the archive preserve semantic document contents and asset bytes; serialized field ordering need not match.
- [ ] Import into a different project location does not require original absolute paths, credentials, sharing secrets, or live agent sessions.
- [ ] Unsupported formats or unsafe/incomplete packages are reported without silently stripping fields or overwriting unrelated project files.
- [ ] Revision retention and asset cleanup policies are documented; export does not silently discard history required by the preservation contract.
- [ ] Behavioral round-trip tests include a representative rich board and metadata unknown to the current editor.

## Blocked by

- [F15 — Undo one agent task while preserving subsequent human work](15-undo-agent-task-selectively.md)

## Scope boundaries

The archive is a snapshot, not a second live synchronized document. Native agent credentials and machine-specific runtime state are not portable board data.

## PRD coverage

[FRAMES v1 PRD](../../../PRD.md), user stories 43, 44, 45, 46, 47, 48, 50, 52. Story references identify relevant scope and validation; they do not claim that this draft or a technical proof completes the production feature.

