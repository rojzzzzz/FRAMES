# ADR 0004 — How agents connect to the board

Status: Accepted by the user, 2026-12-01. Covers the transport, identity, file and library choices for F10 ([#10](https://github.com/rojzzzzz/FRAMES/issues/10)). The tools themselves are specified in [the agent tool reference](../agent-tools.md).

## Context

F10 needs a documented tool contract that any agent client can use to read and edit the board, without a model provider, and that a third adapter can drive without schema changes. The ticket leaves the transport open: MCP is a candidate, not a requirement.

The host already serializes every change through one authority with field revisions and attributed history ([ADR 0001](0001-authoritative-board-history.md), [ADR 0002](0002-production-board-and-startup.md)). Agent reads follow [ADR 0003](0003-agent-context-selection.md): small capped results, fetched on demand. Agents run as separate processes on the host PC, in the project folder, with their own tools and permissions. They write files there, including HTML pages and, later, Python GUIs, and want to show those files on the board.

The host's port changes between launches, the project folder may be shared through Git, and a later Funnel link (F07) exposes the host to remote browsers.

## Options considered

| Question | Options | Chosen |
| --- | --- | --- |
| Where the contract lives | An MCP server inside the host; a per-agent CLI; one contract on the host's HTTP API with thin adapters | One contract on the host, with `frames mcp` as its MCP adapter. Other adapters call the same HTTP API. |
| Who may call it | Anyone who reaches the port; an OS-level check of the calling process; a local secret | A local secret only the PC's user can read |
| How files arrive | Agents upload bytes; agents name a file in the project folder | A path inside the project folder, or short text sent directly |
| MCP implementation | Hand-written JSON-RPC; the official SDK | The official `@modelcontextprotocol/sdk`, pinned to an exact version |
| Tool shape | Raw board commands only; curated tools only; curated tools plus raw commands | Curated tools first, `apply_changes` for the rest |

## Decision

### One contract, served by the host

The tool definitions, validation and results live in the host. It serves them under `/api/agent/`: `GET /api/agent/tools` lists the tools and `POST /api/agent/call` runs one. Every write becomes ordinary board commands that pass through the same authority, checks, history and browser updates as a human edit. There is no second document model and no inference service.

### `frames mcp` is a thin adapter

`frames mcp` is a stdio MCP server that an agent starts from the project folder (or with `--project PATH`). It finds the running host through `.frames/server.lock` and checks its identity through `/api/host`. It reads the secret, relays each MCP tool call to `/api/agent/call`, and returns the result. The host supplies its instance ID to its own agents, including debate turns. Other MCP connections remember the first host they reach. After a restart, a new MCP connection is needed. With no board open, calls fail with `host_unavailable`.

Adding `frames mcp` to an agent's MCP configuration changes none of the agent's own tools, accounts or permissions. FRAMES does not edit agent configuration files.

### Mention runs approve only the board tools (F16)

Accepted by the user on 2026-12-03 as the only way an unattended mention can use the board.

When a collaborator mentions an enabled agent, the adapter adds `frames mcp` for that run only and approves its tools: Claude Code receives `--allowedTools mcp__frames`, and Codex receives `default_tools_approval_mode: "approve"` on the `frames` server in the thread config. A mention runs unattended, so without this the agent stops at its first board read with nobody to answer the prompt (verified live with Codex 0.172). These are FRAMES's own tools, which the agent did not have before, and they reach only the current board through the same checks as any agent client. This is not one of the agent's previously restricted operations (PRD: FRAMES "must not … auto-approve previously restricted operations"). Apart from web search (below), nothing else is approved: project file edits, shell commands and other tools keep the agent's own rules, and a request that needs their approval fails visibly.

**Amended 2026-12-23 (LK-21):** mentions may also search the web, at the user's request, and this is an accepted exception to the PRD line above. Claude Code also receives `WebSearch` and `WebFetch` in `--allowedTools`, and Codex `web_search: "live"` in the thread config. An agent that can read project files and reach outside sites can be told by a page it reads to send content out ([measurement](../measurements/lk-21.md)).

**Amended 2026-12-28 (LK-22):** a guest's request runs without the web unless the host turns on **Web for guests** for that agent (off by default). The host's own requests keep it. The host decides when it launches the agent, from who saved the request. Without the web, Claude Code gets no `WebSearch`, `WebFetch`, shell or file-writing tool, and Codex no web search, shell, plugins, browser, image viewer, MCP server of the host's or app (unless a connector is allowed to guests), and a read-only sandbox without network ([measurement](../measurements/lk-22.md)). The agent is told why. The host's requests, a guest's with the web and a guest's without it each keep their own session.

### What a Share-link guest can start

The agent tools are local, but agent runs are not. The public address refuses every `/api/agent/` request with `403`, even one carrying the secret. Anyone with the Share link can still save a discussion message that mentions an enabled agent, and saving it starts a run on the host PC, with no approval step (PRD: possession of a board link permits immediate editing and agent invocation).

A guest can:

- Start a run of any agent the host enabled in the host menu. Runs queue per agent and use the host's login and usage.
- Write the request the agent receives. The agent runs as the host user, in the project folder, with the board tools approved and its own rules for everything else. Without **Web for guests** it cannot search, open a page or run a command; with it on, it can do all the host's requests can. Either way it can cause whatever those rules allow without asking: typically reading project files (Claude Code; Codex reads them only with a shell) and, with **Web for guests** on and where the host's settings allow it, editing them.
- Read the result, including any project content the agent quotes in its reply or puts on the board.
- Continue the agent's session for guests: one for requests with the web, one for requests without it, so it can draw on other guests' earlier requests but never continues the host's own.

A guest cannot:

- List or run the agent tools, dispatch a task through `/api/agent/tasks`, or connect `frames mcp` through the link.
- Start an agent the host did not enable. A plain `frames` launch enables none.
- Choose the agent's launch options or project folder.
- Approve a permission request. A step that needs approval fails the run.

### Local secret and agent identity

Each new host replaces `.frames/agent-secret` under the project lock with a random 256-bit value, readable only by the PC's user (an owner-only ACL on Windows, mode 0600 elsewhere). Opening an already running host keeps its secret. The host writes `.frames/.gitignore` so the secret and the host lock stay out of Git. Browsers and portable archives never receive the secret.

Every `/api/agent/` request must carry the secret. Requests without it, or with a wrong one, are refused before any board work. Anyone who can read the project folder as the PC's user can act as an agent; the secret keeps browsers, other users and remote collaborators from calling these endpoints. It does not stop them from [starting a run by mentioning an agent](#what-a-share-link-guest-can-start).

Each agent appears on the board as its own participant of kind `agent`, named by the client (`frames mcp` uses the MCP client's name unless `--name` is given). A name always maps to the same participant. Every change it makes records its request ID, and its task ID when given, in history.

### Files come from the project folder

`attach_asset` takes a path inside the project folder. The host resolves the real path, following symbolic links and junctions, and refuses anything outside the folder or inside `.frames`. Short generated text can be sent inline instead, so an agent can attach a Markdown note without writing a file first. Accepted types and size limits are those of [the board format](../board-format.md#images-documents-and-assets).

### Curated tools first

Agents use a few tools that match what they want to do: read the board, create a diagram in one step, add or update objects, attach a file. Host-generated IDs, references between new items and sensible defaults keep calls short. `apply_changes` takes board commands directly for anything those tools do not cover.

### Large documents are read and edited in parts

A document's source can be far larger than an agent should load. `read_objects` still returns at most `sourceChars` of it with `truncated: true`; `read_document` returns any range by line or offset with the total size, and `read_document` with `outline: true` returns the document's map (HTML ids, headings, landmarks, scripts and styles, or Markdown headings, each with line numbers, capped at 150 entries) and `search_document` finds the lines to read. `edit_document` changes a document by exact old/new pairs, all-or-nothing, and saves a new version of its file like `attach_asset` with `objectId`. It uses the same `basedOn` conflict check and review as that replacement, and returns the new revision so the next edit can chain from it. Agents change board documents through these tools, not through project files. The document tools take `id`, as the read tools do; the pair texts are limited to 1,000,000 characters, the inline limit of `attach_asset`.

Each call commits its result atomically. A write carries the board revision the agent read (`basedOn`). F14 applies safe independent fields and records stale proposals alongside the accepted effects. The tool result reports conflicts and is replayable by request ID after restart. F15 covers task undo.

## Consequences

- Any client that can send HTTP with the secret can use the board; MCP clients need only `frames mcp`. A third adapter needs no schema change.
- Agent edits appear in the browser and are attributed in the same history as human edits.
- Agents attach their own HTML and Markdown files without uploading bytes, and cannot read host files outside the project folder, or FRAMES's own state inside `.frames`, through the board.
- The secret protects the agent endpoints against other users and remote callers, not against software already running as the PC's user. That software can already edit the board file directly.
- Enabling an agent on a shared board lets everyone with the link run it on the host PC.
- The MCP SDK becomes a pinned runtime dependency of the `frames` command, listed in the third-party notices.

## Not covered

- F16 measured the page sizes and caps against a 600-object board and kept them; [mentioning agents](../agent-tools.md#mentioning-agents) records the mention payload limits.
- Mentions arrive with F16 (AG-07): a saved `@Agent` message starts the task, and the adapter gives the agent `frames mcp` for that run (see [mentioning agents](../agent-tools.md#mentioning-agents)). Session runtimes and adapters for specific agent products are F11–F13.
- Task undo is F15.

### Images arrive as files, and only Codex creates them (AG-25)

Accepted by the user on 2026-12-07.

Agents never send image bytes through a tool: the model would have to carry the whole picture as text, and a typical generated PNG is about 1 MB. They save the image as a file and attach it by path. Besides the project folder, `attach_asset` accepts a PNG, JPEG, GIF or WebP file inside Codex's `generated_images` folder (`$CODEX_HOME/generated_images`, by default `~/.codex/generated_images`), where Codex writes the images it generates. AG-35 restricts this to the board's own Codex threads: the adapter saves their board association in `.frames/codex-threads/<thread>` before starting a turn, and attachments check the association against the current board ID. Existing images without that association must be generated again by mentioning @Codex on the board. The host resolves links and refuses anything that ends up elsewhere. This adds one read-only location, for image files only, to what the host reads on an agent's behalf; the host reads only the path the agent names, and the board keeps a copy.

Codex's image generation (the `image_generation` feature, stable in Codex 0.174) is paid by the host's own Codex sign-in, like the rest of a Codex run. FRAMES turns the feature on in the thread config of a mention run, which only happens when the host enabled Codex. Claude Code has no image generation, so its prompt tells it to hand photos and illustrations to @Codex by mentioning it in its reply (AG-26 below; IX-06 made that mention start Codex's task).

An image joins a Markdown or HTML document through the document's `images` map (`attach_asset` with `objectId` and `as`), and the agent then writes the name into the source with `edit_document`. For HTML, the board writes the mapped images into the preview and the running app as `data:` addresses when it serves them, so the stored source stays small and an agent can read and search it.

### Diagrams and charts are code, drawn by any agent (AG-26)

A diagram or chart does not need image generation: an agent can write it as SVG, Mermaid or a plotting script. The prompt now tells Claude Code so, and keeps photos and illustrations with Codex. The images guide orders the ways by what a typical host has, not by what looks best. A host cannot be assumed to have Python plotting libraries or mermaid-cli, and an unattended run must not install any (an install is an approval stop), so the first way needs nothing:

1. **Inline SVG written into an HTML document with `edit_document`.** The preview already keeps SVG shapes and text and drops scripts, links, `image` and `use`, and a running app shows it natively. No file, no approval, no project folder change.
2. **SVG as inline text of `attach_asset`** (`name` ending `.svg`): a new image card without writing a file. SVG is text, so it is the one image type text may carry. Other image types still arrive as files.
3. **A PNG rendered by a tool the host already has**, saved under `.frames/renders/` and attached by path.

`.frames/renders/` is the scratch folder for rendered files, so the project folder stays clean. `attach_asset` accepts an image there (PNG, JPEG, GIF, WebP, SVG) and nothing else in `.frames`: the folder must really lie inside `.frames`, the file inside the folder once links are resolved, and the type must be an image whose bytes match. `agent-secret`, `board.json` and every other `.frames` path stay `path_refused`.

Considered and left out: rasterizing SVG to PNG on the host. Node has no built-in rasterizer, and a library (resvg and similar) adds a native binary per platform and needs bundled fonts for chart labels. An SVG in a card or an HTML document is already a picture, so the conversion buys nothing for the board. SVG stays out of `<img src>` in an HTML document: inline SVG goes through the preview's allowlist, a separate SVG file would need its own sanitizing, and the 415 now tells the agent to write it inline.
