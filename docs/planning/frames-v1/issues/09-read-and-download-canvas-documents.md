# F09 — Read and download Markdown documents on the shared canvas

Published: [#9](https://github.com/rojzzzzz/FRAMES/issues/9).

**GitHub label:** ready-for-agent. Work starts only when the blocking issues are resolved.

## What to build

Display Markdown artifacts as resizable, readable canvas objects backed by real files. Remote browser clients can read and download the same document and its referenced board assets.

## Acceptance criteria

- [ ] A Markdown document renders directly on the canvas, retains its original source, and can be moved/resized without converting its contents into a screenshot.
- [ ] A second browser can read and download the artifact through server-provided board URLs without knowing a local filesystem path.
- [ ] Document identities, source, layout, author/editor metadata, referenced assets, and extension metadata survive save/reopen.
- [ ] Document content remains document content: it cannot execute scripts or turn the artifact endpoint into an arbitrary host-file service. HTML documents later gained an explicit, isolated Run action: see [ADR 0005](../../../adr/0005-html-cards-run-scripts.md).
- [ ] Multi-browser tests exercise a research-like document with headings, links/citations, and an image; served asset bytes match the originals.
- [ ] An externally supplied document can be added without requiring an agent or FRAMES-operated research service.

## Blocked by

- [F05 — Draw connected diagrams and preserve image assets](05-draw-rich-diagrams-and-images.md)
- [F06 — Edit one board together with persistent participant attribution](06-collaborate-with-attribution.md)

## Scope boundaries

This is static rendered content. Generated interactive programs, native process spawning, and a full document-editing suite are outside this slice.

## PRD coverage

[FRAMES v1 PRD](../../../PRD.md), user stories 14, 39, 40, 42, 44, 45, 48. Story references identify relevant scope and validation; they do not claim that this draft or a technical proof completes the production feature.

