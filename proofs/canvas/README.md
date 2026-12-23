# FRAMES canvas proofs

A disposable, MIT-licensed browser proof using React Flow 13.0.3. FN-01 demonstrates rendering and document fidelity; FN-02 adds two-participant collaboration, stale-write protection and selective task undo. See the [collaboration/history decision](../../docs/adr/0001-authoritative-board-history.md) for the approach proposed for subsequent production work.

## Run on Windows

Prerequisite: Node.js 24 LTS and npm. From the repository root:

```powershell
cd proofs/canvas
npm ci
npm run dev
```

Open http://127.0.0.1:5173. Drag object headers to move them. Select an object to show resize handles. Edit notes and shapes directly; use **Edit** on the Markdown document and **Read** to render it again. Drag between the right and left connection handles to connect objects. Moving Research carries its children with it.

**Save** downloads a self-contained JSON document. **Open** reopens that file, including image bytes. Reloading starts the original fixture; open your saved file to restore your changes. No autosave is claimed by this proof.

## Shared canvas and task undo

```powershell
npm run shared
```

This builds and starts a local service on port 5174. Open http://127.0.0.1:5174/?shared in two separate browser windows/profiles. Participants join immediately; their identities are scoped to browser sessions. For reproducible names, use `?shared&actor=Alice` and `?shared&actor=Bob` in separate profiles. Text edits commit when focus leaves the field; moving/resizing commits at the end of the gesture. Draft text stays visible while other participants edit. Pan, zoom and selection stay local.

1. In Alice, click **Run agent**. The fixed test agent updates Question and Approach and creates Agent result. The task remains Running with its delayed phase held.
2. In Bob, change Question's text, then leave the field. In Alice, edit `findings.md` and click **Read**. Move Approach in either window.
3. Click **Apply delayed changes**. The new human note remains; its rejected agent replacement appears under **Unresolved changes**. A safe delayed title change still applies.
4. **Save**, then **Open** that file. Both windows receive the reopened board and attributed history.
5. Click **Undo task**. Safe agent text/title changes reverse and its untouched result disappears. The later human note, document and movement remain. The task says **Partially undone**, with the reversal that could not safely apply shown explicitly.

Save/Open in shared mode includes the complete structured history, task state, revision clocks, original board and assets in `frames-collaboration-proof` version 1. Open replaces the shared room for both participants. It rejects racing edits and changes the room generation so old in-flight commands cannot apply to the reopened board. This service holds work in memory: save before stopping it, then open that file after restarting. It is bound to localhost; public sharing and durable recovery remain later tickets.

The synthetic agent uses no inference, external tools, accounts or context-selection policy. The delayed phase is released by a button, not a timer, so the same conflict case is repeatable.

- [FN-02 findings, behavior and limits](../../docs/planning/frames-v1/F02-collaboration-proof.md)
- [Browser verification](evidence/collaboration/browser-result.json); the screenshots of Alice's and Bob's views are not kept in the repository (commit `53cbbca` has them)
- [Before undo](evidence/collaboration/before-undo.json) and [after undo](evidence/collaboration/after-undo.json) snapshots

## Verify

```powershell
npm test
npm run test:browser
```

The 17 document/history/HTTP tests cover field conflicts, ABA writes, identity reuse, task-created objects, references, interleaved tasks, replay validation, restart/reopen, duplicate delivery and chunked Unicode transport. Four browser tests cover the original FN-01 behavior and two independent participant scenarios. Browser tests build the application and test that production build in locally installed Microsoft Edge, headless. Test ports 5183 and 5184 must be free; normal demo ports are left alone. `npm run build` also checks TypeScript and includes original runtime license notices in `dist/`. `npm run preview` serves that build locally.

- [FN-01 findings and limitations](../../docs/planning/frames-v1/F01-canvas-proof.md)
- [Original fixture](public/fixtures/board.json) and [original image](public/fixtures/architecture.svg)
- [Downloaded edited board](evidence/edited-board.json); the screenshots of the initial and the edited/reopened canvas are not kept in the repository (commit `53cbbca` has them)
- [Runtime license inventory](evidence/runtime-licenses.json) and [full upstream notices](THIRD_PARTY_NOTICES.txt)

## Document boundary

`format: "frames-canvas-proof"`, `version: 1`. This format is deliberately separate from the future `.frames` production schema/archive.

| Field | Meaning |
| --- | --- |
| `id` | Stable board identity |
| `nodes` | Ordered objects: stable IDs, type, data, position, style, effective dimensions, parent relationships |
| `edges` | Ordered connectors: stable IDs, source/target object and handle IDs, routing, style, labels |
| `assets` | Original filename, MIME type, original bytes encoded as base64, optional metadata |
| `viewport` | Pan and zoom at save time |
| Other fields | Retained intact at every level |

`src/document.ts` is the parse/edit/serialize boundary. Unknown fields are retained rather than reconstructed from visible objects. Only explicit edits change content; native canvas changes update geometry and selection. Group children use `parentId` and parent-relative positions; parents precede children. Effective dimensions use `width`/`height` after resizing, otherwise `style.width`/`style.height`. React Flow measurements and selection/drag/resize flags are transient view state, though serialized for this small proof; browser equality checks exclude only those node flags and measurements.

Markdown source stays in `data.text`; the renderer produces HTML on the canvas, not a screenshot. Original SVG bytes are present both as a normal fixture file and in the portable JSON. Asset IDs remain stable. Import validates version, identity uniqueness, positions, group references, connector endpoints, viewport, and asset structure before replacing the board. Unsupported versions or broken references produce a visible error and retain current work. This is a proof validator, not a production import security boundary.
