# F01: canvas rendering and document fidelity

Candidate: **React Flow 13.0.3** (`@xyflow/react`), with React 19.3.1, react-markdown 10.1.0 and remark-gfm 4.0.1. The runnable proof lives in [proofs/canvas](../../../proofs/canvas/README.md). Dependencies are pinned in its package manifest and lockfile.

## Outcome

React Flow is viable for FN-01: editable HTML board objects and Markdown coexist with native grouping, connectors, pan/zoom, and resize controls. A downloaded structured document reopens after a page reload with edited geometry, source, metadata, and original image bytes intact. Recommend taking this candidate into FN-02 before any production foundation decision.

The implementation is isolated from production code and does not choose an agent context policy. GitHub issue [#1](https://github.com/rojzzzzz/FRAMES/issues/1) remains subject to human review.

## Licensing evidence

- The installed `@xyflow/react` and `@xyflow/system` packages contain MIT licenses, copyright 2019–2025 webkid GmbH. [Upstream license](https://github.com/xyflow/xyflow/blob/main/LICENSE).
- The maintainers describe the [core as MIT licensed](https://xyflow.com/open-source); paid material consists of additional examples and support. This proof uses the public npm core and independently written components. There is no production key, paid example dependency, hosted canvas service, or license server.
- Attribution remains visible in the canvas. The [upstream repository](https://github.com/xyflow/xyflow) distinguishes its attribution support request from a legal payment requirement.
- Proof code has its own MIT [LICENSE](../../../proofs/canvas/LICENSE). Original notices for all 126 runtime packages are collected in [THIRD_PARTY_NOTICES.txt](../../../proofs/canvas/THIRD_PARTY_NOTICES.txt) and copied into the build. The machine-readable [inventory](../../../proofs/canvas/evidence/runtime-licenses.json) records exact versions and license identifiers. One npm package, react-compiler-runtime, omits a license file; its source points to React's root license, so the collector includes that same upstream MIT notice from the installed React package.

These sources support redistribution in an MIT-licensed, self-hosted application while retaining upstream notices.

## Verification

Environment: Windows, Node.js 24.20.0, npm 11.19.0, Microsoft Edge 158.0.4370.45, Playwright 1.65.1. Browser tests use a 1440 × 1000 viewport and the **production build**, served locally with no external runtime assets or canvas service.

| Check | Evidence |
| --- | --- |
| Runnable note, shape, connector, image, group, Markdown | Browser fixture renders all six; checks Markdown heading/table, original image and connector |
| Moving and resizing | Browser mouse interaction moves and resizes every object, including group and document; saved dimensions and positions are checked |
| Group movement and bound connector | Child screen displacement matches parent displacement; connector path follows moved objects while endpoint/handle IDs remain identical |
| Content and Markdown source | Browser edits note, shape and Markdown; document renders the new heading and reopens with exact source |
| Save/reopen | Downloads JSON, reloads the page, imports the downloaded data, downloads again and compares all durable fields |
| Asset fidelity | Decoded saved bytes match `architecture.svg` byte for byte; the reopened image uses embedded original bytes |
| Extensions and provenance | Exact structured comparison preserves unfamiliar board/node/data/edge/asset fields, citations, conversations, revisions, styles, order and group references |
| Rejected import | Unsupported future version displays an error and leaves current board unchanged; unit checks also cover duplicate identity, broken binding/group/asset and invalid viewport |
| License notices | Build collects original notices for every runtime dependency and packages them with the static output |

Automated commands: `npm test` (three document tests), `npm run test:browser` (TypeScript, production build and two browser tests). Browser errors are asserted absent. [Downloaded document](../../../proofs/canvas/evidence/edited-board.json) and executable tests are retained for the next session. The screenshots of the initial and the edited/reopened canvas are not kept in the repository (commit `53cbbca` has them); the browser tests now save them under `proofs/canvas/test-results/`.

Two integration details matter for follow-up work: React Flow 13 emits `NodeChangeset`/`EdgeChangeset` with `applyTo`, replacing older array utility examples; numeric fit-view padding means pixels, so use explicit percentage padding. ResizeObserver measurements are deferred to the next animation frame to avoid a second layout during observer delivery; user geometry edits apply immediately.

## Extension limitations and remaining decisions

- React Flow supplies a graph/canvas interaction foundation. Sticky notes, Markdown documents, freehand drawing, rotation, whiteboard shortcuts and richer shape tools are application components. Only the six required fixture types, note/shape insertion, connectors and basic editing are demonstrated here. This does not complete F05.
- Grouping in the proof uses fixed parent relationships. Dynamic grouping, ungrouping, nested-group UX and rotation-aware connector routing still need implementation and validation if this candidate is adopted.
- Markdown supports headings, emphasis, lists, tables, blockquotes and code through the open-source renderer. It remains scrollable on the canvas; source editing is plain text. Raw HTML is not rendered. Math, Mermaid, rich text editing, resource attachment and custom directives need explicit renderer extensions. Source remains unchanged by rendering.
- Unknown JSON metadata is retained; unsupported object types use the default renderer and do not acquire their original visual behavior. Unknown versions are rejected rather than silently migrated. JSON extension values follow JavaScript's JSON value/number model; this is not a byte-preserving parser for arbitrary JSON text.
- Embedded base64 is a convenient disposable proof boundary, with roughly one-third encoding overhead. Working asset files and a portable `.frames` archive remain production work. Large assets, lifecycle, content hashing, recovery, credentials and migrations are outside this proof.
- The renderer currently stores React Flow's node/edge fields directly. Production should define its own semantic schema and adapter around these interactions, keeping extension preservation explicit. Native canvas state is not evidence of collaborative conflict handling.
- Collaboration, synchronization, stale edits, selective task undo, session semantics, Tailscale sharing, remote asset delivery and the 10-person/2–3-agent capacity target are unproven here. FN-02 must validate the candidate's collaboration/history approach before committing production code.
- Build completes with upstream module-directive warnings and a roughly 639 kB minified JavaScript chunk (about 205 kB gzip). No performance or bundle optimization claim is made by FN-01.
