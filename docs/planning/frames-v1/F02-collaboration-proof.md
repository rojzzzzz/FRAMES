# F02: collaborative edits and selective task undo

The [runnable canvas proof](../../../proofs/canvas/README.md) now supports two independent browser participants and a fixed synthetic agent through a local authoritative service. The demonstrated approach is structured commands with per-field revision checks and attributed compensating undo. The [ADR](../../adr/0001-authoritative-board-history.md) records the recommendation for subsequent production work, pending human review of FN-02.

## What was demonstrated

Two browser contexts receive the same committed board over server-sent events. Humans can edit while an agent task is Running. That task updates Question and Approach and creates an Agent result note, then holds a prepared second phase. A person subsequently edits the touched Question, an unrelated Markdown document and the position of the touched Approach.

Releasing the delayed phase preserves the newer human note and records the rejected agent proposal. Its independent safe title change still applies. After saving and reopening this history, undo restores the safe agent text/title changes and removes the untouched agent-created result. It retains the newer human note, unrelated Markdown and moved object. Both clients show **Partially undone** and the unresolved reversal. Their complete exported snapshots are equal.

This resolves the feasibility blocker with a viable online-host history approach. It does not select Q13, integrate an actual agent runtime, deliver production collaboration or implement the later release-capacity target.

## Reproduce

From `proofs/canvas`, run `npm ci` if needed, then `npm run shared`. Use two browser profiles at `http://127.0.0.1:5174/?shared&actor=Alice` and `http://127.0.0.1:5174/?shared&actor=Bob`. Follow the five steps in the [README](../../../proofs/canvas/README.md#shared-canvas-and-task-undo). Text commits on blur; move/resize commits on gesture completion. Shared Save/Open includes history and affects both participants. Normal FN-01 standalone behavior remains at `npm run dev` on port 5173.

The deterministic agent has three initial effects and two prepared delayed fields. Its delayed phase is explicitly released, removing timing dependence and paid inference from the scenario. The same browser/HTTP command boundary accepts human and synthetic agent edits.

## Model and behavior

| Concern | Demonstrated rule |
| --- | --- |
| Authority | Synchronous command application on one Node.js HTTP service; monotonically increasing journal revision |
| Convergence | Both clients project the same authoritative document; snapshots delivered over SSE, with full state sent on reconnect |
| Field edits | Data/style keys are independent; position is one atomic field, width and height are separate fields; overlapping parent/child paths are rejected |
| Stale writes | Expected field revision and object incarnation must match; otherwise current and proposed values are recorded as a conflict |
| Human drafts | Draft remains local while focused; its original expected revision is retained across incoming remote edits; stale commit is rejected visibly |
| Attribution | Journal records actor ID/name/kind, task ID, timestamp, accepted before/after values and revisions; task records its requesting participant |
| Safe undo | New compensating history entry reverses only that task's accepted changes, in reverse order; unrelated fields are retained |
| Repeated task writes | Logical revision tracking reverses successive own writes while stopping at intervening work by someone else |
| Equal-value changes | Revision ownership protects against ABA: a person can change text and restore the same value without giving ownership back to the agent |
| Created objects | Later edits retain the object; later incoming connectors or group-child references also prevent removal |
| Reused identities | Incarnation checks prevent an old write or inverse from modifying a deleted/recreated object with the same ID |
| Partial undo | Safe reversals apply; unsafe reversals remain unresolved and visible; repeating undo cannot retry them destructively |
| Reopen | Parser replays accepted history from the base board and checks before values, resulting board and clocks before replacement |
| Racing reopen | Current revision must match the Open request; replacement changes the room generation and rejects old in-flight commands |
| Retried commands | A command identity already present in history returns the recorded receipt without repeating its task/effects |
| Unicode | HTTP UTF-8 decoding preserves text even when a multibyte character crosses request-body chunks |

The saved format is `frames-collaboration-proof`, version 1, wrapping the original `frames-canvas-proof` board. It adds `baseBoard`, `revision`, `versions`, `incarnations`, `history` and `tasks`. Unknown extension data and original assets remain intact. Selection, measurement, viewport interaction and uncommitted drafts remain client-local. No production `.frames` schema or archive is claimed.

## Verification and retained evidence

Environment: Windows, Node.js 24.20.0, locally installed Microsoft Edge 158.0.4370.45 and Playwright 1.65.1. The browser tests run the production static build and real local HTTP/SSE server, using two isolated storage contexts. Tests use ports 5183/5184 so an existing demo on 5173/5174 can keep running.

Commands:

```powershell
cd proofs/canvas
npm test
npm run test:browser
```

- 17 document, collaboration/history and HTTP tests: original fidelity; disjoint and same-field changes; selective/early/nonlatest-task undo; later edits/references on created objects; ABA writes; repeated task writes and human interleaving; identity reuse; history replay/tamper rejection; restart/open then undo; duplicate delivery; racing/invalid Open; chunked Unicode.
- Four production browser tests: the two existing FN-01 checks, two-participant agent/delay/undo/reopen convergence and concurrent human-draft conflict handling. The main shared scenario asserts no browser page errors and compares full exported snapshots from both clients.
- TypeScript and Vite production build; original runtime notices remain packaged for all 126 runtime dependencies. No new npm dependencies or paid/cloud collaboration component was added. Existing upstream bundle-size/module-directive warnings remain.
- [Browser result](../../../proofs/canvas/evidence/collaboration/browser-result.json), [Alice view](../../../proofs/canvas/evidence/collaboration/alice.png), [Bob view](../../../proofs/canvas/evidence/collaboration/bob.png), [before undo](../../../proofs/canvas/evidence/collaboration/before-undo.json), [after undo](../../../proofs/canvas/evidence/collaboration/after-undo.json).

## Boundaries for production implementation

The authority is in memory. Save/Open and reopening an exported file on a fresh authority are proven; crash-safe autosave and recovery are not. The server binds to localhost and has a 2 MB proof request limit. Public access, Funnel behavior, real runtime sessions and the stated 10-person/2–3-agent capacity remain later work.

The shared UI edits existing object text/geometry. Object creation and edge changes are exercised by the synthetic agent/model and model tests; the complete standalone drawing UI is not synchronized in this proof. Deletion, dynamic regrouping, ordering, nested/reference dependency cycles and richer structural operations need a production semantic schema and broader invariants. The proof conservatively retains objects rather than promising every safe inverse can always be found.

Conflict entries are retained unresolved in the journal. The proof displays the kept and proposed values and partial task result; it does not implement a resolution/redo workflow or merge text at character level. A later successful edit does not erase earlier conflict evidence. Drafts and connection presence are not portable history. Identity is persistent browser-session attribution, not verified authentication.

SSE broadcasts the full snapshot/history after each command. No diff compression, slow-client backpressure policy, journal compaction or durable receipts for zero-effect/repeated-undo commands are implemented. Requests that create no new history entry do not acquire persistent idempotency receipts. A failed network acknowledgement can leave a local draft pending; no offline replay policy is selected.

Replay validates accepted board history and clocks, but exported files are not signed audit records. Production needs stricter operation/task lifecycle validation, durable atomic commit/acknowledgement, retention/migration rules, asset lifecycle, richer referential integrity and explicit manual conflict resolution. These limitations do not prevent the required safe delay/undo scenario; they define the next production work.

## Sources

The [React Flow multiplayer guide](https://reactflow.dev/learn/advanced-use/multiplayer) distinguishes graph interaction state from application collaboration responsibilities. [Node.js HTTP documentation](https://nodejs.org/docs/latest-v24.x/api/http.html) describes the request/response APIs used for the local command and event-stream transport. The synchronization, conflict and undo conclusions above come from this repository's implementation and behavioral tests.
