# FRAMES v1 — Product Requirements Document

Status: Product scope confirmed by the user. Agent context selection (Q13) resolved in [ADR 0003](adr/0003-agent-context-selection.md).

License: MIT. Host platform: Windows. Initial capacity target: 10 people and 2–3 active agents per board.

## Problem Statement

People working alone or with a team need a shared visual workspace inside an existing project. They want to draw, collect information, discuss ideas, and ask their existing agents to contribute directly to that workspace. Teammates must be able to join by opening a link, without installing software or creating accounts.

The workspace must work with different agent runtimes and model providers as the user's preferences change. It must retain the structure and provenance of the work, remain portable with the project, and run on the user's own PC using the user's agents and accounts.

The product reference is Claude Whiteboards. FRAMES is an independently implemented, MIT-licensed whiteboard whose agent interface is open and provider-independent.

## Solution

FRAMES is a multiplayer digital whiteboard hosted on a Windows PC. After initial prerequisites are configured, the host runs one command inside a project folder to start the server and open the board in a browser. Tailscale Funnel provides the initial public sharing route. Anyone with the board link can immediately join, edit, and give work to connected agents. Collaborators need only a browser.

People use normal whiteboard objects: shapes, sticky notes, arrows and connectors, text, images, groups, sections, and diagrams. They mention an agent on a board item or selection to request an explanation, investigation, diagram, image, document, or project change. Explanations remain attached to the request; generated content appears nearby and links back to it. Documents are readable directly on the canvas and available to remote collaborators.

Each board has one dedicated session per connected agent. Different agents can work concurrently while humans continue editing; requests within a single agent session queue. Agents edit the board directly. An agent task can be undone as one action while preserving later human work.

FRAMES supplies instructions and whiteboard tools. Agents retain their own accounts, models, tools, configuration, and permissions. Claude Code and Codex receive first-class support initially. The integration contract must allow other agents, including OpenCode with DeepSeek or local-model runtimes, without changing the board format or tying the product to a model provider.

The board and its generated assets live in the project's `.frames` folder. A documented, versioned schema has a readable working representation and a self-contained `.frames` archive for export/import. Both represent the same board data. The host PC must remain online and running the server for anyone to access it.

### Vocabulary

| Term | Meaning |
| --- | --- |
| Project | The existing local folder associated with a board and used as the agent's working context. |
| Board | A persistent shared canvas with objects, connections, conversations, assets, and history. |
| Board object | An addressable item such as a sticky note, shape, connector, image, or document. |
| Artifact | Content produced or attached to the board, including Markdown, images, and other files. |
| Host | The person and Windows PC running the server and connected agents. |
| Collaborator | A person accessing the board through its link, including the host. |
| Agent runtime | Software such as Claude Code, Codex, or OpenCode that manages model inference, tools, permissions, and conversations. |
| Agent session | A dedicated conversation for one board and one agent. |
| Agent task | One request to an agent and the board changes and outputs attributed to it. |
| Agent adapter | The integration that connects a runtime to instructions, session lifecycle, and whiteboard tools. |
| Context selection | The policy for which board and project information an agent receives with a request or retrieves during it. See [ADR 0003](adr/0003-agent-context-selection.md). |

## User Stories

### Starting and sharing

1. As a host, I want to start FRAMES with one command inside an existing project, so that I can bring a whiteboard into my current work.
2. As a host, I want startup to open the board in my browser, so that I can begin working immediately.
3. As a host, I want to copy a sharing link, so that teammates can join from other PCs.
4. As a collaborator, I want to open that link without creating an account or installing networking software, so that joining is immediate.
5. As a collaborator, I want to edit immediately after joining, so that I do not wait for approval or a role assignment.
6. As a solo user, I want the same board and agent workflow without inviting anyone, so that team setup is unnecessary for personal work.
7. As a host, I want the product to run on my Windows PC, so that my PC and existing agents provide the service.
8. As a collaborator, I want a clear disconnected state when the host is unavailable, so that I understand whether my actions can reach the board.

### Working on the canvas

9. As a collaborator, I want to create and edit shapes, sticky notes, text, and images, so that I can use FRAMES as a normal digital whiteboard.
10. As a collaborator, I want to connect and arrange objects into diagrams, so that relationships remain visible and editable.
11. As a collaborator, I want to group content into meaningful regions, so that larger boards remain navigable.
12. As a collaborator, I want changes from people and agents to appear live, so that we can work together.
13. As a collaborator, I want to select, move, resize, rotate, layer, and edit objects, so that I control the board's layout.
14. As a collaborator, I want to interact with documents and discussions on the canvas, so that generated work remains connected to its visual context.
15. As a collaborator, I want explanations attached to the item that prompted them, so that I can follow a discussion without searching a global chat.
16. As a collaborator, I want to address another participant in a board conversation, so that discussions can involve both people and agents.

### Working with agents

17. As a collaborator, I want to mention a connected agent on an item or selection, so that I can request work where it is relevant.
18. As a host, I want to connect Claude Code and Codex, so that I can use my existing agents and accounts.
19. As a user, I want to replace or add agent runtimes and model providers, so that my board remains useful when my tools change.
20. As an integration developer, I want an open, documented whiteboard tool contract, so that another capable agent can read and edit boards.
21. As a host, I want one dedicated session per board and agent, so that each agent retains that board's conversation without sharing a session across boards.
22. As a collaborator, I want to address a particular connected agent, so that the intended agent receives the request.
23. As a collaborator, I want any link holder to be able to invoke agents, so that the team has equal participation in the board.
24. As a user, I want agents to use their existing tools and capabilities, so that FRAMES does not duplicate my research, image-generation, or development setup.
25. As a collaborator, I want an agent to investigate a question and publish its findings on the board, so that everyone can read the result.
26. As a collaborator, I want an agent to create or revise a diagram directly, so that its contribution becomes part of the shared canvas.
27. As a collaborator, I want an agent to attach an image or other artifact it can produce, so that the board can hold more than text.
28. As a collaborator, I want to see when an agent lacks a requested capability or fails, so that I can change the request or choose another agent.
29. As a user, I want explicit requests to be able to change actual project files, so that agents can perform useful project work.
30. As a user, I want ordinary discussion and research requests to produce board content, so that they do not imply a request to modify project files.
31. As a host, I want agents to retain their configured permissions, so that connecting FRAMES does not silently expand their authority.

### Parallel work and undo

32. As a collaborator, I want different agents to work at the same time, so that independent tasks can progress in parallel.
33. As a collaborator, I want requests to the same agent session to queue, so that its conversation has a coherent order.
34. As a collaborator, I want to continue editing while an agent works, so that agent execution does not lock the board.
35. As a collaborator, I want delayed agent edits to preserve newer human work, so that an old view of the board cannot silently overwrite current work.
36. As a collaborator, I want to undo an agent task as one action, so that recovering from an unwanted result is straightforward.
37. As a collaborator, I want task undo to preserve later human changes, so that reversing the agent's work does not reverse other people's work.
38. As a collaborator, I want outputs and changes attributed to their originating task and agent, so that I can understand where they came from.

### Documents, assets, and preservation

39. As a remote collaborator, I want to read generated research directly on the board, so that access does not depend on the host's local filesystem.
40. As a collaborator, I want a Markdown artifact to retain its source and render as readable canvas content, so that it remains usable as both a file and a visual object.
41. As a collaborator, I want generated objects to link back to their request, so that conclusions and diagrams retain their context.
42. As a collaborator, I want access to the underlying document or asset, so that I can download or reuse it.
43. As a project owner, I want boards and assets stored with the project, so that I can back up, move, and optionally version the work.
44. As a project owner, I want to save and reopen a board without losing its content, structure, or layout, so that the saved document represents the real workspace.
45. As a project owner, I want creators, timestamps, conversations, citations, and revision information preserved, so that provenance survives beyond a live session.
46. As a project owner, I want a single portable export containing the board and its assets, so that I can transfer a complete document.
47. As a recipient, I want to import that archive on another host without broken absolute paths, so that the board remains usable elsewhere.
48. As an integration developer, I want a documented, extensible format that preserves unfamiliar metadata, so that integrations and format evolution do not silently destroy information.
49. As a host, I want autosave and recovery to preserve confirmed saved work after a restart, so that interruption does not corrupt the board.
50. As a project owner, I want credentials and live agent connections kept out of portable exports, so that sharing a document does not transfer my accounts.

### Open-source adoption

51. As a developer, I want MIT-licensed project code, so that I can inspect, modify, redistribute, and build on FRAMES under that license.
52. As a developer, I want documented storage and agent contracts, so that integrations can evolve without replacing the product.
53. As a host, I want the first version tested with 10 people and 2–3 active agents on one board, so that the stated capacity reflects a working collaboration scenario.

## Implementation Decisions

### Confirmed product and integration boundaries

- Windows is the only supported host operating system in v1. Collaborators use a browser; they do not need Windows, an agent installation, or Tailscale.
- Daily startup is one command from the associated project folder. Initial installation, agent authentication, and host-side Tailscale setup may be prerequisites; startup must make unmet prerequisites actionable.
- Tailscale Funnel is the initial sharing mechanism. The real-time transport and remote asset access must be validated through Funnel before treating sharing as complete.
- Possession of a board link permits immediate editing and agent invocation. There is no sign-in, invitation approval, or separate guest permission workflow in v1.
- Attribution uses persistent participant identities and display names without implying verified real-world identity. Joining must not require a naming step before editing.
- The host PC and server must remain running and connected. There is no always-on cloud replica in v1.
- A board is associated with one project folder. This is the assigned working context, not a claim of enforced filesystem confinement.
- FRAMES preserves existing agent tools, configuration, accounts, and permissions. It must not silently change permission modes, auto-approve previously restricted operations, or introduce a separate filesystem sandbox. Web search in mentions is the accepted exception ([ADR 0004](adr/0004-agent-tool-contract.md)).
- Agents may modify actual project files when explicitly requested. Board discussion alone does not constitute a request for project changes.

### Logical modules and contracts

- The canvas client provides whiteboard interaction, attached conversations, readable artifact objects, task progress, and live collaboration.
- The board service is the shared authority for human and agent board changes. Clients and agent tools use the same document rules; an agent must not bypass provenance, validation, or collaboration by overwriting a saved snapshot.
- The agent interface exposes structured discovery, read, and edit operations over stable board and object identities. Its contract is documented independently of any model provider.
- Agent adapters handle runtime-specific session startup, instruction delivery, progress, and results. Tool compatibility and delivery of incoming mentions are separate integration responsibilities.
- Claude Code and Codex have first-class adapters initially. Other runtimes can integrate through the public contract and an appropriate instruction-delivery adapter. Compatibility must be demonstrated rather than inferred solely from a runtime supporting tools.
- There is one dedicated session for each board/agent pair. Agent-session bindings remain host runtime state; portable boards do not require another host to inherit live session identifiers or credentials.
- Different agent sessions may execute concurrently. Requests within one session queue. A reconnect must not inadvertently dispatch the same request twice. Interrupted work must be distinguishable from successfully completed work.
- FRAMES does not implement its own research service, image-generation provider, model billing, or model inference. Requested outputs depend on the connected agent's available tools.
- The artifact service makes authorized board artifacts available through board URLs. Remote collaborators never need host-local file paths. This service is limited to board artifacts and does not become a general filesystem browser.
- Exact transports, canvas engine, collaboration algorithm, implementation language, and process packaging remain technical decisions. MCP is a candidate for the tool interface, not a substitute for runtime-specific task delivery.

### Interaction and conflict behavior

- A request has a stable identity and an origin on the board. Replies remain associated with that origin, and generated objects appear nearby with a reference back to the request.
- A mention sends its origin, selection, explicit attachments and a one-line board hint. The agent retrieves anything else through capped board tools, and project files only through its own tools ([ADR 0003](adr/0003-agent-context-selection.md)).
- Agent responses edit the canvas directly, without a default proposal-approval step. An agent can add explanations, document objects, diagrams, images, and other supported static artifacts.
- Markdown documents retain their source and render directly on the canvas. Opening or downloading the underlying artifact remains available.
- Each agent task has attributable board changes. Undo targets those changes rather than restoring an old snapshot of the entire board.
- A delayed edit or task undo must not silently discard newer human edits. If a requested reversal conflicts with later changes, preserve those changes and make the unresolved result visible. Exact merge mechanics require validation.
- Task undo applies to board changes. It does not claim to roll back external tool effects or arbitrary project-file changes.
- The layout and controls must make the product understandable without taglines, helper copy, or redundant secondary labels, following the project's UI instructions.

### Storage and information preservation

- Working state lives in a project-local `.frames` folder with readable board data, Markdown documents, and separate binary assets. Export/import uses a self-contained `.frames` archive of the same logical document and assets.
- Define one documented, versioned schema rather than unrelated working and export formats. Custom file extensions must not require a proprietary or opaque format.
- Persist content and Markdown source; stable board, object, artifact, participant, and task identities; positions and dimensions; rotation, style and ordering; groups and sections; connectors and their bindings; conversations; citations and references; creator/editor attribution and timestamps; revision metadata; and original assets.
- Use stable asset identities and package-relative references for portable content. Imports must not depend on absolute paths from the original host.
- Preserve extensible metadata and unfamiliar fields through supported round trips. When a format version cannot be handled safely, report that limitation rather than silently stripping information.
- Retain revision information and task attribution needed for history and undo. The exact history retention and asset cleanup policy remains to be designed; export must not silently reduce the preservation contract.
- A portable archive is a consistent document snapshot with its required assets. It does not silently synchronize back to the live board after export.
- Autosave must protect confirmed persisted state and recover from interrupted writes. Crash-recovery records, user-visible history, and native agent conversation history are distinct concerns.
- Credentials, sharing secrets, and machine-specific agent runtime state stay outside portable board content. Installed agents retain ownership of their native tools and session storage.

## Testing Decisions

The user confirmed the testing boundaries: exercise complete workflows through browsers and the public agent interface, and verify preservation by saving, exporting, importing, and reopening boards.

Tests should assert externally visible behavior and saved document meaning. Avoid tests that mirror component structure, private method calls, or a particular synchronization library.

### Primary testing boundary

Use a running FRAMES server with multiple browser clients and the public agent interface. Most requirements should be verified through this single product boundary. Deterministic test agents can exercise queued requests, task attribution, failures, delayed edits, and undo without making paid inference calls. Focused live smoke tests must additionally prove the Claude Code and Codex adapters.

Test persistence through the product's save/reopen and export/import interfaces. Compare semantic document contents and asset integrity rather than requiring identical serialization order or host-specific runtime state.

### Acceptance scenarios

1. **Windows startup and guest joining:** After prerequisites are configured, start from an existing project with one command. A second PC opens the Funnel link, edits immediately, and invokes an agent without installing networking software or creating an account.
2. **Whiteboard collaboration:** Two browser clients create and modify text, shapes, notes, images, groups, and connected diagrams. Both converge on the same board state and remain editable while an agent works.
3. **Agent session boundaries:** Claude Code and Codex each receive requests in a dedicated session for the current board. Requests to one agent are ordered; activity in another board does not enter the same session.
4. **Portable agent contract:** A deterministic third adapter can discover, read, and edit a board through the public contract without changing the board schema or adding a model-provider dependency.
5. **Remote research artifact:** A remote teammate requests research. Its Markdown source and any assets are retained, the result is readable on the canvas, and the underlying artifact is accessible from that teammate's browser.
6. **Origin and provenance:** Responses remain attached to their request, generated objects reference it, and subsequent save/reopen preserves creator, editor, agent, task, and citation information.
7. **Existing permissions:** Connecting FRAMES does not change the configured agent permission policy. An explicit project-change request can use existing authorized tools; an unavailable capability or denied action is reported without silently expanding permissions.
8. **Parallel work:** Different agents perform independent tasks while humans edit. Requests within one session queue, and reconnecting does not duplicate dispatch of already accepted requests.
9. **Stale edits:** Delay an agent result while a human changes the same content. Applying the result must preserve the newer human work or surface a conflict without discarding it.
10. **Task undo:** Undo a task that created and changed multiple objects after another person has made subsequent edits. The task's changes are reversed where safe, unrelated work remains, and conflicting later work is preserved.
11. **Document round trip:** Save, restart, export, and import a representative board containing text, layout, nested groups, bound connectors, Markdown, images, conversations, provenance, and extension metadata. Compare meaningful state and original asset integrity after each operation.
12. **Moving hosts:** Import a portable board under a different project location. Board content and asset references work without the original absolute paths, credentials, or live agent bindings.
13. **Recovery:** Interrupt persistence and restart. The last confirmed persisted revision remains readable, references do not point to incomplete assets, and interrupted tasks are not presented as completed.
14. **Network interruption:** Disconnect and reconnect collaborators and the host. Clients indicate connection state and recover consistently when the service returns; no cloud availability is implied while the host is off.
15. **Capacity through Funnel:** Validate a representative board with 10 connected people and 2–3 active agents through the actual sharing route. Record host hardware, workload, response times, and observed failures. Numeric latency thresholds and a representative board-size fixture remain to be established before implementation acceptance.
16. **Export boundaries:** Verify that archives contain the required board data and assets while excluding credentials, sharing secrets, and machine-specific live connections.

### Prior art and unresolved validation

The repository currently contains only a placeholder entry point and no application or test suite. There are no existing testing seams to preserve.

Before choosing the canvas foundation, validate that its extension points can support readable Markdown objects, shared agent edits, and task-level undo without losing later human work. Validate real-time traffic and remote artifact delivery through Funnel. These are implementation investigations, not already proven capabilities.

Context-selection tests follow the acceptance scenarios in [ADR 0003](adr/0003-agent-context-selection.md). Do not substitute the entire board, a local region, or an automatic project scan.

## Out of Scope

- Running generated interactive applications inside the canvas in v1.
- Spawning generated native applications, including the proposed Tkinter example, in v1. Ordinary project work through existing agent tools remains in scope when requested and permitted.
- Linux or macOS hosting in v1.
- Always-on cloud hosting, replication, or availability while the host PC is off.
- Guest account creation, sign-in, invitation approval, or a separate permission tier for agent invocation.
- FRAMES-provided inference, research subscriptions, image-generation services, or changes to agents' native tools and accounts.
- A new enforced filesystem sandbox around connected agents.
- Attaching arbitrary existing agent conversations; the agreed initial workflow uses dedicated board/agent sessions.
- Guaranteed automatic compatibility with every unmodified runtime regardless of its integration capabilities.
- Undoing arbitrary external tool effects or project-file changes through canvas undo.

## Further Notes

### Explicitly open decisions

- **Q13 — Context selection:** Resolved 2026-11-28 in [ADR 0003](adr/0003-agent-context-selection.md). F16 set and measured the selection budget, hint cap and page sizes ([mentioning agents](agent-tools.md#mentioning-agents)).
- **Canvas foundation and collaboration:** Choose a genuinely compatible open-source foundation after validating document rendering, synchronization, and task undo together. Excalidraw is a researched candidate, not a selected engine.
- **Integration mechanics:** Validate runtime-specific instruction delivery, session recovery, progress, cancellation, and permission interactions for Claude Code and Codex without modifying their configured capabilities.
- **Schema and retention:** Design the versioned schema, revision retention, safe import/export, recovery, and asset lifecycle around the preservation requirements. Preserve metadata rather than prematurely flattening the document.
- **Capacity fixture and thresholds:** Establish representative board complexity, host hardware, browser coverage, and measurable performance criteria for the agreed 10-person/2–3-agent target.

These open decisions constrain implementation; the confirmed product scope does not resolve them by implication. This PRD does not authorize replacing them with unreviewed defaults.

### Reference material

These sources informed investigation. They do not imply that a canvas engine, synchronization library, or tool transport has been selected.

- [Claude Whiteboards](https://support.claude.com/en/articles/18324319-get-started-with-claude-whiteboards): product reference.
- [Tailscale sharing guide](https://tailscale.com/docs/use-cases/application-testing/share-local-dev-server-with-internet): browser-accessible sharing from a local service.
- [Excalidraw license](https://github.com/excalidraw/excalidraw/blob/master/LICENSE), [scene API](https://plus.excalidraw.com/docs/sdk/excalidraw/api/props/excalidraw-api), and [file schema](https://plus.excalidraw.com/docs/sdk/codebase/json-schema): candidate canvas and structured format.
- [JSON Canvas](https://jsoncanvas.org/spec/1.0/) and [OpenRaster](https://docs.krita.org/en/general_concepts/file_formats/file_ora.html): examples of documented visual documents and portable asset packaging.
- [Claude Code MCP](https://code.claude.com/docs/en/mcp), [Channels](https://code.claude.com/docs/en/channels), and [sandboxing](https://code.claude.com/docs/en/sandboxing): tool access, runtime-specific incoming work, and the distinction between working directory and isolation.
- [Codex app-server](https://learn.chatgpt.com/docs/app-server): runtime session and turn integration.
- [OpenCode MCP](https://opencode.ai/docs/mcp-servers/): another runtime that can consume an open tool interface.
- [MIT license](https://opensource.org/license/mit): the confirmed project license.
