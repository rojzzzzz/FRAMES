# ADR 0005 — HTML cards run their scripts

Status: Accepted by the user, 2026-12-02. Partly superseded by [ADR 0007](0007-shared-state-for-html-cards.md), which adds one shared store per card. Shipped in WB-19. Supersedes the "cannot execute scripts" criterion of [F09](../planning/frames-v1/issues/09-read-and-download-canvas-documents.md) for HTML documents; Markdown documents stay static.

## Context

F09 treated every document as static content that "cannot execute scripts". Collaborators and agents also put self-contained HTML apps on the board: tools, demos and interactive reports whose interface is built by JavaScript. A static projection shows those as blank or broken pages.

## Decision

HTML cards must keep running their scripts. Each HTML card shows the static preview by default, and anyone on the board can run the original file from the card. The board format describes this in [HTML apps](../board-format.md#html-apps).

A running card is isolated:

- from the board: it runs in a sandboxed frame with an opaque origin, so it cannot read board data, cookies or the host's other endpoints;
- from the network: its content security policy and connection allowlist block every network request, WebRTC included;
- from other cards and other collaborators: each collaborator gets their own storage for each card, kept outside `board.json`.

The file itself is never changed. Download returns the uploaded bytes.

## Consequences

- Removing HTML apps, or limiting HTML cards to the static preview, needs a new decision that supersedes this one.
- A browser that cannot prove it enforces the network block, such as an outdated one, shows a message instead of running the app.
- Apps can't load anything from the network, so they must be self-contained: inline scripts, styles and `data:` or `blob:` resources.
- Personal app state belongs to one collaborator in one card. It is not shared, it is not board history, and undo doesn't reach it. [ADR 0007](0007-shared-state-for-html-cards.md) adds a separate store that a card shares with everyone running it.
