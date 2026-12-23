# F04: persistent Windows project board

The first production path lives at the repository root. After setup, `frames` from an existing Windows project starts its local host and opens the board. Another invocation opens the same running host; after termination, a new host reads the same `.frames/board.json`.

## Delivered behavior

- Create and directly edit notes, text and shapes. Move by the grip, resize from corners, rotate with a handle or exact numeric control, and change stacking order. Rotation-aware resizing fixes the opposite corner. The selected object remains in its actual layer.
- Save automatically after an edit pause or gesture completion, or immediately with Save. The status distinguishes Unsaved, Saving, Saved and Not saved. Acknowledgement follows the flushed/replaced working file. Failure retains local edits and offers Retry; receipt identity prevents duplicate changes after a lost acknowledgement.
- Preserve stable IDs, text, position, size, rotation, style, order, attribution, timestamps, structured history, and unfamiliar extension metadata. Production data is semantic and independent of React Flow's runtime state.
- One writer per project, available-port startup, automatic browser opening, repeat-launch reuse and stale-process lock reclamation. Separate project folders have independent documents/hosts. Missing build/runtime prerequisites and invalid saved files produce startup errors.
- MIT source distribution and original notices for all 26 pinned runtime packages. Source packaging includes the CLI, full source/build scripts/tests, compiled server/domain JavaScript, built client, license and format documentation. The package is installed into an isolated workspace prefix and started against a separate project to validate the installed Windows shim and runtime layout.

See [startup and use](../../../README.md), [working document format](../../board-format.md), and [production decision](../../adr/0002-production-board-and-startup.md).

## Acceptance verification

`npm run test:all` builds and checks TypeScript, then runs 12 domain/storage/editor/launcher tests and three running-product Microsoft Edge tests. The browser tests start real CLI host processes from temporary project folders with Unicode and spaces; they terminate and restart them to check the saved product rather than only a serialization helper.

| Requirement | Verification |
| --- | --- |
| Start inside chosen project and open its board | CLI process uses its working directory; host tests verify browser opener URL on initial/repeated startup |
| Restart reopens saved work | Browser creates/edits/transforms/layers, reads confirmed disk state, terminates the host, starts another and compares complete documents |
| Create/edit/move/resize/rotate/layer | Real browser input exercises all three initial types, pointer rotation, rotated resizing, dragging and layer controls |
| Versioned `.frames` storage | File format/version, identity/provenance, per-field revisions and history validated in model/store/product tests |
| Preserve unfamiliar metadata | Seeded extensions at board/actor/object/content/geometry/style/provenance survive UI edits and a host restart |
| Distinguish confirmed/unconfirmed state | Browser holds a request and verifies Unsaved/Saving with disk unchanged; confirmation changes to Saved only after release |
| Failed save retains local work | Injected disk failure keeps store/file unchanged; browser error retains edited text, reports Not saved and succeeds on Retry |
| Lost acknowledgement | Editor resends the same request receipt; authority does not duplicate its accepted history entry |
| Concurrent/request sequencing | Overlapping store saves preserve both objects; stale same-field writes are rejected atomically, independent fields remain usable |
| Required notices/source distribution | Production build collects/copies original notices; package whitelist excludes boards, host locks, proofs and tests |
| Useful controls without helper copy | Direct canvas, three creation tools, exact properties and save state; desktop/mobile captures retained |

Evidence is retained under [docs/evidence/F04](../../evidence/F04): a complete board after restart and browser result metadata. The screenshots of the empty and edited desktop and of the mobile layout are not kept in the repository; commit `53cbbca` has them. The production build has the upstream module-directive warnings already observed in the proofs; no build failure is hidden by them.

## Boundaries

This slice is a localhost solo board. It does not implement public sharing, participant collaboration, agent integration, portable export/import, attached document reading, connected diagrams or power-loss recovery. Their document collections and history boundary are shared, so those later tickets extend this foundation. The accepted agent context policy is unchanged.

The host remains tied to the running terminal and selected project. It does not claim to isolate agents to that directory. Project files are not exposed through a general file-browsing endpoint. The `.frames/server.lock` file is host state; the board file is portable semantic data for subsequent archive work.
