# Agent tool reference

Agents read and edit a FRAMES board through the tools below. [ADR 0004](adr/0004-agent-tool-contract.md) records why the contract has this shape; [the board format](board-format.md) defines the objects the tools return.

The read and write tools below are available over MCP and HTTP.

## Connecting

### Through MCP

Add `frames mcp` to the agent's MCP configuration, started in the project folder:

```json
{ "command": "frames", "args": ["mcp"] }
```

| Option | Meaning |
| --- | --- |
| `--project PATH` | Project folder, when the agent starts elsewhere |
| `--name NAME` | Name on the board; defaults to the MCP client's name |

`frames mcp` finds the running board on its own, on whatever port it is. Open the board with `frames` first. After FRAMES restarts, calls return `host_restarted` until the MCP client reconnects. Use an MCP client that supports the 2025-11-25 protocol or an earlier supported revision. If the client name does not meet the board naming rules below, set `--name`.

If your Windows MCP client cannot launch the npm command shim, use `node` as the command and pass the absolute path to the installed `bin/frames.mjs` as the first argument, followed by `mcp` and the options above.

MCP tools have the names and input schemas below. A result is returned as `structuredContent` and as the same JSON in a text block. `view_object` also returns an MCP image block; the JSON includes image dimensions and mapping, without repeating the image bytes as text. An error is a result with `isError: true` whose JSON is the [error object](#errors). When tool discovery fails, the MCP request error carries that object in its `data`.

### Over HTTP

Any other client can call the host directly, on its local address. The Share link refuses these endpoints.

Open a scratch project's board with `frames`. From the FRAMES checkout, run the [standalone HTTP example](../scripts/agent-example.mjs) with Node.js 24 or later.

```sh
node scripts/agent-example.mjs "<project folder>"
```

Each run adds a Delivery diagram and a Markdown card to that board. The client updates one shape, verifies that a stale edit is rejected, and reads back the shape and document. It prints the board, participant, task, request, object and asset IDs as JSON. It uses only Node.js built-ins and the public HTTP contract.

1. Read the secret from `.frames/agent-secret` when connecting to a host. Each new host replaces it.
2. Read `.frames/server.lock` for `url` and check that `GET <url>api/host` returns the same `instanceId`.
3. Send every request with `Authorization: Bearer <secret>` and `X-Frames-Agent: <URL-encoded name>`.

| Request | Result |
| --- | --- |
| `GET /api/agent/tools` | `{ "tools": [{ "name", "description", "inputSchema" }] }` |
| `POST /api/agent/call` with `{ "requestId", "taskId"?, "tool", "arguments" }` | `200` with the tool's result, or an error status with the [error object](#errors) |

`requestId` is required and unique per change: 1 to 128 letters, digits, `_`, `.`, `:` or `-`, starting with a letter or digit. `taskId` uses the same characters. Sending the same `requestId` again returns the original result without repeating the change, so a lost response can be retried safely. `frames mcp` creates one per tool call and reuses it for retries on the same host. After a restart, connect to the board again.

`taskId` is optional. It attributes changes and held-back proposals to the originating task. MCP callers pass it as a `taskId` argument on any write tool.

Request bodies are limited to 2 MB.

The name in `X-Frames-Agent` is the agent's participant on the board: 1 to 40 characters, no `@` or line breaks. A name always maps to the same participant, ignoring letter case and Unicode form. When someone on the board already uses the name, the agent appears as `Name (agent)`, or `Name (agent 2)` and so on if that is taken too.

## IDs and revisions

### `celebrate`

Take an empty arguments object. `celebrate` plays confetti; `commiserate` sends a hug with brief rain. Everyone on the board sees a pill naming the agent. Reduced motion uses a still pill. One 10-second limit per board covers both effects; the result is `{ revision, played }`, with `played: false` when limited. Effects are transient and never saved or added to history. People can use `/celebrate` and `/rain` in discussion. Running HTML cards can use `frames.celebrate()` and `frames.rain()`; call only from the action deciding a winner, after its shared write succeeds, never from change listeners.

### `commiserate`

Takes an empty arguments object and returns `{ revision, played }`. Sends a hug with brief rain for sad news; offer help, and never rain on someone's work unprompted. Shares the transient delivery and 10-second limit of `celebrate`.

- The board has one `revision`, increased by every change. Every result includes it.
- Objects, connectors and discussions have stable IDs. The host creates IDs for new items; an ID is never reused after removal.
- Within one call, new items can refer to each other by a `ref` the agent chooses. The result maps each `ref` to its new ID.
- Write tools take `basedOn`, the board revision the agent read. A proposal conflicts if its field changed after that revision, its target was removed or restored since that read, or an explicit precondition no longer matches. Geometry and style each have one revision for the entire field.
- Safe independent fields can apply in the same call. A partial response is HTTP 200 with `outcome: "partial"` and `conflicts`. Structural commands (such as deletion and connector cleanup) are checked as a unit. Attachments keep the source and image map together. The host commits accepted effects and conflict records in one save.
- When every change is blocked, HTTP 409 `stale` includes `outcome: "conflicted"`, `revision` and `conflicts` in `error.details`. That revision records the attempt even when the board objects stay as they were. A retry with the original request ID returns the original outcome. Read again and use a new request ID to submit a revised proposal.

Unknown fields already on the board are kept when an agent updates an object.

### `view_object`

See part of the board as a picture. An image card or the visible part of a rendered Markdown/HTML card shows on its own. Any other object or a connector shows the board region around it as the canvas draws it: a section or group with what it holds; anything else with every object its connectors join, directly or through others, and the sections and groups holding them, plus 40 units of margin. The host uses the board's renderer with a frozen snapshot, including its crop, attached images and document styles. HTML uses the static card preview; scripts do not run. A region renders in the light theme, so fills and strokes show the colours stored on the board, without the grid, selection or discussion marks. A message ID shows the area a person circled for that message: the board around its loop, with the loop drawn over it, at the objects' places now. No object is changed. Requires Microsoft Edge on the host. Each render uses a temporary browser profile; no Playwright browser download is needed.

| Argument | Meaning |
| --- | --- |
| `id` | Object or connector ID, or the ID of a message with a circled area |

The picture is at most 1,024 pixels per side and is never enlarged. Over HTTP, `image` contains `mimeType`, base64 `data`, `width` and `height`. Over MCP, the bytes arrive once as an image block; dimensions remain in the JSON. `revision` identifies the snapshot.

`mapping` maps thumbnail fractions to canvas coordinates: `board = origin + x * xAxis + y * yAxis`, with `x` and `y` from 0 to 1, measured from the thumbnail's top left. For a feature at 42%, 31%, use `x = 0.42`, `y = 0.31`. This includes any letterboxing in the card; the pictured crop is already applied. For a region the axes are upright: `origin` is its top-left corner on the board, `xAxis` its width and `yAxis` its height. The axes account for the card's scale, rotation about its center and containing sections/groups. `crop` gives image-source fractions for image cards. Use the mapping returned with that thumbnail; read again after the card changes. This tool locates features and does not create annotations.

A missing object returns `not_found`; a missing registered file returns `file_not_found`. A card or region that cannot render returns `render_unavailable` (HTTP 503). Invalid arguments return `invalid_arguments`.

## Limits

`board_info` returns the current values. Mention payloads have [their own limits](#mentioning-agents).

| Limit | Value |
| --- | --- |
| Outline page | 200 entries |
| Search results per page | 50 |
| IDs per `read_objects` call | 50 |
| Serialized JSON per `read_objects` page | 2 MB |
| Document source returned per object | 100,000 characters |
| Shared values returned per HTML card | 20,000 characters of JSON |
| Board commands per write call (including generated commands) | 500 |
| Characters per `read_document` call | 20,000 by default; up to 100,000 |
| Matches per `search_document` call | 100 |
| Inline text for `attach_asset` | 1,000,000 characters |
| File for `attach_asset` | 25 MB |

Paged results return `next`, a cursor to pass as `cursor` for the following page. A cursor is valid until the board changes; an outdated cursor returns `stale_cursor`.

## Objects in tool input

Write tools describe objects in a flat form:

| Field | Meaning |
| --- | --- |
| `type` | `note`, `text`, `shape`, `sticker`, `section` or `group`; `add_objects` also takes `link` |
| `text` | Note, text box or shape label, section title, sticker emoji, or link title (up to 200 characters) |
| `url` | A `link` card's address, in `add_objects` only: `http` or `https`, no spaces or password, up to 2,048 characters |
| `shape` | Shape outline for `shape` objects, from the [shape list](board-format.md#shapes); default `rectangle` |
| `x`, `y` | Canvas position of the top-left corner, or relative to `parent` |
| `width`, `height` | Size, 64–8192 by 48–8192. Defaults: 240×180 (circles and rounded squares 180×180), sections 640×420 |
| `rotation` | Clockwise degrees; default 0 |
| `style` | Any [style field](board-format.md#object) (`fill`, `stroke`, `color`, `textSize`, …); omitted fields use the browser's defaults |
| `parent` | ID or `ref` of a section or group |

A **link card** holds an address and a title. FRAMES never fetches the page for an agent, so a card an agent adds has no preview: it shows its address, and its saved preview reads `status: "unavailable"` with the site name. A person can press Refresh on it to have the host fetch one. The title (`text`) defaults to the site name. `update_objects` changes a link's `text` and `style`, geometry and parent as for any object, but never its address or preview, and `apply_changes` can neither create a link nor set its `url` or `preview`. To work from a page, use your own web tools or connectors.

Images and documents are created with `attach_asset` and changed in place with `edit_document`; pen strokes and other content with `apply_changes`.

New agent-created `text` objects treat width and height as minima, including raw `apply_changes` creates. The host conservatively grows height for wrapping and padding; width grows only to accommodate a glyph larger than the requested inner width. Read back the saved geometry before laying out nearby labels. Text that cannot fit within the 8192-pixel height limit is refused without saving the call. Existing objects and human-created text keep their dimensions.

## Reading

### `board_info`

No input. Returns the board and the caller's identity. The hint includes up to four section names, each capped at 32 characters.

```json
{
  "boardId": "board-…", "title": "Launch plan", "revision": 418,
  "hint": "rev 418 · 112 objects · 6 sections: Roadmap, Risks, … +2 more",
  "you": { "participantId": "agent-…", "name": "Planner" },
  "limits": { "outlinePage": 200, "searchPage": 50, "readIds": 50, "sourceChars": 100000, "rangeChars": 20000, "searchMatches": 100, "readPageBytes": 2000000, "writeItems": 500 }
}
```

### `board_outline`

Lists what is on the board, without bodies.

| Input | Meaning |
| --- | --- |
| `within` | Optional section or group ID; lists descendants at any depth and connectors with both ends inside |
| `cursor`, `limit` | Paging; `cursor` up to 80 characters; `limit` up to the outline page size |

```json
{
  "revision": 418,
  "entries": [
    { "id": "object-…", "type": "section", "title": "Roadmap", "parent": null },
    { "id": "object-…", "type": "shape", "shape": "diamond", "title": "Ship?", "parent": "object-…" },
    { "id": "connector-…", "type": "connector", "from": "object-…", "to": "object-…", "title": "yes" }
  ],
  "next": "…"
}
```

`title` is the first line of the object's text, up to 120 characters; a document's file name; a connector's label. Entries follow the board's back-to-front order; connectors come after the objects.

### `read_objects`

Returns the full current content of objects or connectors.

| Input | Meaning |
| --- | --- |
| `ids` | 1 to 50 object or connector IDs, in the order to return them |
| `cursor` | Optional continuation with the same IDs in the same order, up to 80 characters |

```json
{ "revision": 418, "items": [ { "id": "object-…", "type": "note", "content": { "text": "…" }, "geometry": { … }, "style": { … }, "incarnation": 7, "revision": 412, "versions": { "text": 412, "geometry": 9, "style": 7 }, "provenance": { … } } ] }
```

A poll card with two votes:

```json
{ "id": "object-…", "type": "document", "source": "<!doctype html>…", "shared": { "keys": { "question": "Pick a name" }, "owned": [ { "participantId": "…", "name": "Ann", "value": "Atlas" }, { "participantId": "…", "name": "Bob", "value": "Beacon" } ] }, … }
```

Items are records as defined in [the board format](board-format.md). A link card also returns `url`, its whole `title` and `kind`, the kind of page its address names: `Google Doc`, `Google Sheet`, `Google Slides`, `Google Form`, `Google Drive file`, `Figma file`, `Notion page`, or `Web page` for any other. A Markdown or HTML document also returns its source as `source`, with `truncated: true` when it exceeds the limit; documents and images include asset metadata in `asset`. Image bytes are omitted. An HTML document whose card has a [shared store](adr/0007-shared-state-for-html-cards.md) also returns `shared`, read-only: `keys` maps each shared key to its value, and `owned` lists each participant's own value as `{ "participantId", "name", "value" }`, with `name` left out for someone who has left the board. A card with no store has no `shared`. `shared` holds up to 20,000 characters of JSON. A larger store keeps whole entries in order and adds `"truncated": true` and `"omitted": { "keys": n, "owned": n }`, the counts it left out. Agents cannot write shared state. If an individual record exceeds the page limit, reading that record returns `too_large`. An unknown or removed ID returns `not_found`. A document whose source file is missing returns `file_not_found`.

### `search_board`

Finds text on the board: object text, section titles, connector labels, document file names and Markdown or HTML source.

| Input | Meaning |
| --- | --- |
| `query` | Text to find, 1 to 200 characters (counted as characters), case-insensitive |
| `cursor`, `limit` | Paging; `cursor` up to 80 characters; `limit` up to the search page size |

Returns outline entries with a `match` excerpt of up to 200 characters around the first hit. Search skips missing document source files and still searches their board text and file names.

### `read_document`

Reads part of one Markdown or HTML document's source, or its outline, so a large document never has to be read whole.

| Input | Meaning |
| --- | --- |
| `id` | Document object ID |
| `startLine`, `endLine` | 1-based lines, `endLine` inclusive and optional; to the end of the document when omitted |
| `offset` | Instead of lines: character offset to start at, from 0 |
| `length` | Most characters to return; defaults to `rangeChars`, at most `sourceChars` |
| `outline` | `true` returns the document's map instead of source; send it alone, without the range fields (`invalid_arguments` at `arguments/outline` otherwise) |

A part stops at a line end when the cap falls inside a line and the part holds more than that line, so it can be shorter than `length`. Lines end at `\n`.

```json
{ "revision": 418, "id": "object-…", "assetId": "<sha256>", "name": "app.html", "mediaType": "text/html",
  "totalChars": 276401, "totalLines": 4002, "offset": 0, "length": 19980, "startLine": 1, "endLine": 285, "source": "…", "nextOffset": 19980 }
```

`nextOffset` is present while source remains inside the requested range; pass it as `offset` to continue. `source` is the exact text `edit_document` matches. A line or offset past the end returns `invalid_arguments` with `totalChars` and `totalLines`; an ID that is not a document returns `invalid_arguments`; a missing source file returns `file_not_found`.

#### Outline

`outline: true` returns the map of the document, so an agent finds the part to change without reading the rest. For a 340,000-character HTML app it is about 5 KB.

```json
{ "revision": 418, "id": "object-…", "assetId": "<sha256>", "name": "app.html", "mediaType": "text/html", "totalChars": 343405, "totalLines": 4846, "total": 87,
  "outline": [ { "tag": "style", "line": 3, "endLine": 805, "chars": 38870 },
               { "tag": "section", "id": "panel-31", "line": 3321, "endLine": 3423 },
               { "tag": "h2", "line": 3322, "endLine": 3322, "text": "Panel 31" },
               { "tag": "script", "line": 4043, "endLine": 4744, "chars": 53200 } ] }
```

- HTML: elements with an `id`, headings `h1`–`h6` (`text`, up to 80 characters), landmarks (`header`, `nav`, `main`, `aside`, `footer`, `section`, `article`, `form`, `dialog`), and `script` and `style` blocks (`chars` of inline code, or `src` for an external script), in document order.
- Markdown: headings, each with the lines of its section.
- `line` to `endLine` (1-based, inclusive) is a range to pass as `startLine` and `endLine`. `total` counts every entry found. At most 150 entries are returned: past that, plain `id` elements are left out first, then the end; `truncated: true` shows entries are missing, so use `search_document` for the rest.

Navigate a large document by outline, then `search_document`, then a `read_document` range, then `edit_document`.

### `search_document`

Finds text inside one document's source and returns where it is.

| Input | Meaning |
| --- | --- |
| `id` | Document object ID |
| `query` | 1 to 500 characters (counted as UTF-16 units); literal text, or a JavaScript regular expression with `regex: true` |
| `regex` | Optional; `true` reads `query` as a regular expression |
| `caseSensitive` | Optional; matching ignores case by default |
| `limit` | Matches to return, up to `searchMatches` (default 20) |

```json
{ "revision": 418, "id": "object-…", "assetId": "<sha256>", "totalChars": 276401, "totalLines": 4002, "count": 3,
  "matches": [ { "line": 1001, "column": 13, "offset": 71873, "length": 4, "text": "<img class=\"logo\" src=\"logo.png\"> <!-- LOGO -->" } ], "truncated": true }
```

`text` is the match with up to 60 characters of its line on each side. `count` is the total number of matches (counted up to 10,000); `truncated` shows that `matches` holds fewer. A pattern that does not compile returns `invalid_arguments`. A regular expression runs in a worker thread and is stopped after 2 seconds with `search_timeout`, so a pattern with catastrophic backtracking, such as `(a+)+$`, cannot stall the board; plain text search never times out.

### `read_guide`

Opens a guide: workflow advice for one kind of work, such as [large documents](../src/server/guides/large-documents/SKILL.md), kept out of the mention prompt until the work calls for it ([ADR 0006](adr/0006-agent-guides.md)).

| Input | Meaning |
| --- | --- |
| `name` | Optional guide name, up to 64 characters. A name longer than 64 characters is not rejected: it returns `not_found` with the guide names. Without it, the call lists every guide. |

```json
{ "guides": [ { "name": "large-documents", "description": "Use when a document is too large to read whole, or you need to find or change part of one." } ] }
{ "name": "large-documents", "description": "…", "content": "# Large documents …" }
```

An unknown name returns `not_found` with the guide names in `details.guides`.

## Writing

Every write tool takes `basedOn` and an optional `taskId`, and returns at least `{ "revision" }`.

### `create_diagram`

Creates shapes and the arrows between them in one step.

| Input | Meaning |
| --- | --- |
| `nodes` | Objects in the [flat form](#objects-in-tool-input), each with a `ref`; `type` defaults to `shape` |
| `edges` | `{ "from", "to", "label"?, "arrow"?, "fromSide"?, "toSide"? }`; `from` and `to` are node `ref`s or existing IDs; `arrow` is `none`, `end` (default) or `both` |
| `section` | Optional title; puts the diagram in a new section sized to fit |
| `at` | Optional `{ x, y }` for the diagram's top-left corner |
| `direction` | `right` (default) or `down`, for the automatic layout |

Limits: up to 500 `nodes` and 500 `edges`; `name` up to 120 characters, `text` and `section` up to 200,000, an edge `label` up to 1,000.

A section must fit within the board size limits. Nodes in a new section can use another node ref as their parent. The frame expands around negative positions while keeping the nodes in place on the canvas. When nodes omit `x` and `y`, the host lays them out in layers following the edges, in `direction`. Without `at`, the diagram goes to the right of the existing content. Explicit `x` and `y` are relative to `at`, or to the node's parent if given. Edge sides default to the sides facing each other.

```json
{ "revision": 419, "created": { "start": "object-…", "ship": "object-…" }, "connectors": ["connector-…"], "section": "object-…" }
```

### `add_objects`

| Input | Meaning |
| --- | --- |
| `objects` | Objects in the [flat form](#objects-in-tool-input), with `x` and `y`; an optional `ref` per object |
| `connectors` | Optional, as `edges` in `create_diagram` |
| `arrows` | Optional annotation arrows: `{ "from": { "x", "y" }, "to": { "x", "y" }, "name"?, "stroke"? }` in board coordinates; `to` is the tip. Up to 500 arrows, name up to 120 characters, stroke a six-digit hex color. |

Limits: up to 500 `objects` and 500 `connectors`; `name` up to 120 characters, `text` up to 200,000, a connector `label` up to 1,000, a link `url` up to 2,048.

Returns `created` (ref to ID, or a list of IDs in input order when no refs are given) and `connectors`.

A `link` object needs `url` and takes its title as `text`; it is saved without a fetched preview.

With `arrows`, also returns `arrows` (IDs in input order). Call `view_object`, locate the feature in its thumbnail and apply its coordinate mapping. Send `objects: []` for arrows alone. Each arrow is an editable pen-stroke board object above the content, using the existing move, resize, style and delete operations. Its endpoints must differ and its padded bounds must fit within 8192 by 8192 and the board coordinate limits. The original asset stays untouched. For labels use text objects; for circles use circle shapes with transparent fill. These annotations stay at their board positions when the underlying card moves.

### `update_objects`

| Input | Meaning |
| --- | --- |
| `objects` | `{ "id", …fields to change }` using the [flat form](#objects-in-tool-input); `style` fields merge into the current style |
| `connectors` | Optional `{ "id", "label"?, "arrow"?, "stroke"?, "from"?, "to"?, "fromSide"?, "toSide"? }` |
| `remove` | Optional object and connector IDs to delete; connectors of a removed object go with it |

Limits: up to 500 each of `objects`, `connectors` and `remove`; `name` up to 120 characters, `text` up to 200,000, a connector `label` up to 1,000.

Changing any of `x`, `y`, `width`, `height` or `rotation` writes the object's geometry field; the others keep their current values. A removed section or group must be empty or be removed with its contents in the same call. An existing object keeps its type.

### `attach_asset`

Puts an image, Markdown or HTML file on the board, or attaches an image to a document.

| Input | Meaning |
| --- | --- |
| `path` | File inside the project folder, absolute or relative to it. An image can also come from `.frames/renders/` or [Codex's generated images](#images-and-image-generation) |
| `text`, `name` | Instead of `path`: inline Markdown or HTML, or SVG, and its file name (`.md`, `.html`, `.svg`) |
| `x`, `y`, `width`, `height`, `parent` | Placement in the [flat form](#objects-in-tool-input); without a position, the object goes to the right of the existing content |
| `objectId` | Optional existing image or document to show the new file in instead of creating an object. An image `path` with the `objectId` of a Markdown or HTML document attaches the image to that document |
| `as` | With an image and a document `objectId`: the name the document uses for the image, such as `hero.png`; default is the file name |

Limits: `path` up to 32,767 characters, `name` 255, `as` 200, inline `text` 1,000,000.

The media type follows the extension, with image types checked against their file signatures; the [board format](board-format.md#images-documents-and-assets) lists accepted types. A Markdown file's relative image paths that point to images inside the project folder are attached with it. The board keeps its own copy, so later edits to the file show only after attaching it again with `objectId`.

```json
{ "revision": 420, "objectId": "object-…", "assetId": "<sha256>", "mediaType": "text/html" }
```

#### Images and image generation

Agents never send image bytes through the tools. An agent saves or generates the image as a file, then attaches it by path.

- **Allowed paths.** The project folder (outside `.frames`); `.frames/renders/`, the scratch folder for charts and diagrams an agent renders, for PNG, JPEG, GIF, WebP and SVG, and nothing else in `.frames` (`agent-secret` stays refused); and, for PNG, JPEG, GIF and WebP only, the `generated_images` folder of Codex (`$CODEX_HOME/generated_images`, by default `~/.codex/generated_images`; Codex writes each image to `<thread>/<file>`). Only threads started for this board are accepted; ask @Codex on this board to generate a new image if a path is refused. The path is resolved through links and refused when it ends up anywhere else, so `..`, junctions and symbolic links cannot leave these folders, and `.frames/renders` itself must lie inside `.frames`. Anything else is `path_refused`.
- **Limits.** 25 MB; the signature must match the extension (`unsupported_file`, 415); a document attachment holds up to 500 images, and an HTML document shows PNG, JPEG, GIF and WebP images, not an SVG file: write an SVG into its source instead (see below).
- **A new image card.** `attach_asset` with an image `path` and no `objectId`.
- **An image in a document.** `attach_asset` with the image `path`, the `objectId` of the Markdown or HTML document and `as`. The document's source is untouched; the result returns `reference`, the name to use. Then `edit_document` writes it into the source: `<img src="hero.png" alt="…">` in HTML, `![…](hero.png)` in Markdown. The card shows the image as soon as the source names it. For HTML, the board writes the image into the card's preview and app as it serves them; the stored source stays small and readable.
- **Stale writes.** The attachment changes the document's `images` field, so it conflicts like any other write when the document changed after `basedOn`. Attaching with an `as` that is already in use replaces that image.

Photos and illustrations come from Codex's own image generation, paid by the host's Codex sign-in. Codex saves the image and reports its path. Any agent can draw a diagram or chart as code, with no renderer installed:

- **Inline SVG in an HTML document.** `edit_document` writes `<svg viewBox="…">` with shapes and text into the source. The preview keeps those elements and drops scripts, links, `image` and `use`.
- **SVG text as a card.** `attach_asset` with `name` `chart.svg` and the SVG as `text` creates an image card without a file. SVG is the only image type `text` can carry.
- **A rendered PNG.** Saved by a tool the host already has (matplotlib, mermaid-cli) in `.frames/renders/`, then attached by path as above. Agents do not install renderers.

```json
{ "revision": 421, "objectId": "object-…", "assetId": "<sha256>", "mediaType": "image/png", "reference": "hero.png" }
```

### `edit_document`

Changes the source of a Markdown or HTML document in place, by exact replacement. Use it instead of attaching the whole file again.

| Input | Meaning |
| --- | --- |
| `id` | Document object ID |
| `edits` | `{ "old", "new" }` pairs, applied in order, each to the result of the one before |

Limits: up to 500 `edits`; `old` and `new` up to 1,000,000 characters each.

Each `old` must be non-empty and occur exactly once in the source at that point; `new` may be empty to delete. The call is all-or-nothing: if any pair fails, nothing changes. It saves a new version of the document's file like `attach_asset` with `objectId`, keeps the card and its position, and an HTML card or app is shown again from the new source. The card's image map is unchanged: attach images first with `attach_asset`, then write their names with `edit_document`.

```json
{ "revision": 421, "objectId": "object-…", "assetId": "<sha256>", "mediaType": "text/html", "edits": 2, "totalChars": 276431, "totalLines": 4002 }
```

Pass `revision` as `basedOn` of the next edit to chain edits without reading again. The edit applies to the document as it is now: if another change to the document is newer than `basedOn`, the call returns `stale` with a conflict on `assetId` and `images`, like a stale `attach_asset`, and nothing changes.

A pair that cannot apply returns `422 edit_failed` with `details.edit` (the 0-based pair) and `details.found` (`0`, or how many times `old` occurs, with the first line numbers in `details.lines`). Search the document, copy the text exactly, add surrounding text until it is unique, and retry.

### `react`

Adds or removes your own reaction on a message. FRAMES never reacts on an agent's behalf.

| Input | Meaning |
| --- | --- |
| `messageId` | ID of a message in the discussion that mentioned you |
| `emoji` | One of 👍, ❤️, 🙌, 😂, 👀 or 🎉 |
| `active` | `true` to add your reaction; `false` to remove it |

Send the saved human mention's `taskId` and the current `basedOn`, like other writes. The host checks that the mention addresses your participant and that the target message is in that same discussion. A missing mention, a mention addressed to another agent, or a message elsewhere returns `reaction_refused` without changing the board. No caller-supplied participant ID is accepted. Other people's reactions remain unchanged. The result includes `revision`; retries with the same request ID return the saved result.

### `suggest_replies`

Offers quick replies as buttons under your answer, for a question to the requester that has a few clear answers, such as "Shorter", "Punchier" or "More playful". It changes no board data: FRAMES saves the options as `suggestions` on the answer message it posts when your task ends, so a task that fails or is interrupted offers none. A person's click posts the option as their own message, in reply to your answer and mentioning you, so it reaches you as an ordinary mention. The buttons disappear once anyone replies in that thread, and while you are turned off or go by another name, since nobody would get the reply.

| Input | Meaning |
| --- | --- |
| `options` | 1 to 3 different replies of up to 40 characters each, on one line, with no `@`. Surrounding spaces are trimmed after the length check, and options that differ only in letter case count as the same |

Send the `taskId` of the mention you are answering, as an argument or beside the call; no `basedOn` is needed. A call outside a running mention task, or for another task, returns `suggestion_refused`. A call that breaks the rules above returns `invalid_arguments` or `too_large`. The result includes `revision` and the saved `suggestions`. Calling it again during the same task replaces the earlier options.

### `start_debate`

Starts a debate that FRAMES runs between two agents, with a vote, for a person who asked you in ordinary words to debate or argue a question with another agent. Call it instead of arguing in the chat; a message that only mentions a debate is not a request. The host takes every turn itself (4 for a joke, 6 for a serious debate), so end your task with at most one short line: FRAMES posts its own "Started a debate" reply. The exact form `@Agent debate @Agent <question>` keeps working without the tool. See [ADR 0009](adr/0009-debates-run-by-the-host.md).

| Input | Meaning |
| --- | --- |
| `question` | What to debate: up to 300 characters, with at least one letter or digit |
| `opponent` | The other agent’s name, up to 80 characters. Optional when exactly one other agent is connected; with only you connected you argue both sides. Required when several others are connected |
| `tone` | `joke` or `serious`, only when the person said so; otherwise the agents judge the question as they do for the typed form |

Send the `taskId` of the person's message you are answering. The person who wrote it is the asker: only they can end the vote or stop the debate, and the host's connectors serve the turns as they serve that person's own requests. The debate has the message's ID, so one message starts at most one debate: a second call for the same message, from you or another agent, or after a restart, returns that debate with `started: false` and starts nothing. You argue the first side. The result includes `debate` (`id`, `agents`, `tone`) and `started`.

A call outside a task you are running, for another task or a finished one, for a message another agent wrote, or from inside a debate turn returns `debate_refused`. An opponent who is not a connected agent, a missing opponent when several are connected, or yourself as the opponent when another agent is connected returns `invalid_arguments` with the connected names. Other broken rules return `invalid_arguments` or `too_large`.

### `apply_changes`

Applies [board commands](board-format.md#commands-and-history) directly, for anything the other tools do not cover.

| Input | Meaning |
| --- | --- |
| `commands` | Up to 500 of `create`, `set`, `delete`, `order`, `connect`, `set-connection` and `disconnect` |

Commands carry their own `expected` revisions and `incarnation`, read from `read_objects`; `basedOn` is still required. New objects and connectors need an ID unused on the board. Files are registered with `attach_asset`, not the `asset` command. Discussion commands and `rename` are not accepted.

## Errors

Every error has the same shape:

```json
{ "error": { "code": "stale", "message": "object-… changed after revision 412.", "details": { … } } }
```

| Code | HTTP | Meaning | `details` |
| --- | --- | --- | --- |
| `unauthorized` | 401 | Missing or wrong secret | |
| `reaction_refused` | 403 | The reaction does not target a message in the discussion of a saved human mention addressed to this agent | |
| `debate_refused` | 403 | `start_debate` was called outside a person's message task this agent is running now, for another task, for a message another agent wrote, or from inside a debate turn | |
| `suggestion_refused` | 403 | `suggest_replies` was called outside a mention task this agent is running now, or for another task | |
| `host_unavailable` | — | No running board for the project (`frames mcp` only) | `project` |
| `host_restarted` | — | The MCP connection belongs to an earlier host |
| `debate_save_failed` | 503 | The host could not save the debate, so it did not start |
| `host_error` | 503 | The host could not complete the request, for example when a write could not be saved. From `frames mcp`, also when the board stopped replying: read the board before repeating a write | |
| `unknown_endpoint` | 404 | No agent endpoint at that address for that method | |
| `unknown_tool` | 404 | No tool with that name | |
| `invalid_arguments` | 400 | Input does not match the tool's schema | `path`, the failing part of the call, such as `arguments/objects/2/x` or `requestId` |
| `not_found` | 404 | IDs or refs that are not on the board | `ids`, and `removedAt` with each removed ID's revision |
| `stale` | 409 | All proposed changes were blocked by revision conflicts | `revision`, `outcome`, and `conflicts`: `{ id, field, basedOn, changedAt, current, proposed, reason }` per conflict. Raw commands may also include the explicit `expected` precondition. When a board rule rejects the change before it is recorded, there is no `outcome`, `revision` is the current one, and each conflict has only its `id`. |
| `stale_cursor` | 409 | The board changed since the cursor was issued | |
| `invalid_change` | 422 | The change breaks a board rule, such as a parent cycle or a non-empty container removed | `id`, the item the rule is about, such as the removed container |
| `path_refused` | 403 | The path is outside the project folder, `.frames/renders` and Codex's generated images, or inside `.frames` other than `renders` | `path` |
| `file_not_found` | 404 | No file at the path | `path` |
| `unsupported_file` | 415 | The file type is not accepted | `path`, `mediaType` |
| `too_large` | 413 | A file, text or call exceeds its limit | `limit` |
| `search_timeout` | 422 | A `search_document` regular expression ran longer than 2 seconds and was stopped. Simplify the pattern or search plain text | `id`, `timeoutMs` |
| `request_conflict` | 409 | The `requestId` was already used for a different call | |

Messages are written for people and may change; branch on `code`.

## Dedicated sessions

The host can be given an `AgentAdapter` when creating its board server. FRAMES
opens that adapter once per board ID and stable agent participant ID, at the
start of the first task for that binding. The session object stays on the host
for its lifetime. The adapter owns native session IDs and credentials. Keep
them out of task explanations, board writes and tool arguments.

`open({ boardId, agentId })` returns a session with
`run(payload, { requestId, taskId, call })`. A session runs one request at a
time in arrival order. Other bindings can run while a task waits. The adapter
awaits its work and any calls to `call(tool, arguments)` before returning.
FRAMES scopes each board tool call to the agent and task, generates a distinct
tool request ID, and uses the same write and revision checks as other agent
clients. An adapter uses the `basedOn` revision from the content it read.

`run` returns `completed`, `interrupted` or `failed` with an explanation.
A failure includes a code, such as `capability_unavailable` or
`permission_denied`. An exception opening or running the adapter produces
`runtime_error`. FRAMES reports the outcome and advances the queue without
retrying the adapter or changing its permissions. Tools already committed
remain in board history if a later step fails.

The lifecycle fixture registers the deterministic adapter directly on the
host. With an adapter registered, a local caller can send
`POST /api/agent/tasks` using the existing agent secret and agent-name header.
The JSON body contains `discussionId`, `requestId` (the ID of a saved
collaborator message) and an explicit `payload`. Each message addresses one
task in this fixture, so its ID is also the task ID in board history. The
first delivery returns HTTP 202. Equivalent delivery to the same board and
agent returns the same task with HTTP 200. Changing the payload or agent for
that request returns HTTP 409. After a host restart, FRAMES refuses to
dispatch requests with a saved result or an earlier task write.

| Code | HTTP | Meaning |
| --- | --- | --- |
| `request_missing` | 404 | `requestId` is not a saved collaborator message in that discussion |
| `search_timeout` | 422 | A `search_document` regular expression ran longer than 2 seconds and was stopped. Simplify the pattern or search plain text | `id`, `timeoutMs` |
| `request_conflict` | 409 | The request was already delivered with a different payload or agent |
| `request_finished` | 409 | The request already has a saved result |
| `request_incomplete` | 409 | The request already changed the board without saving a result |
| `task_finished` | 409 | Returned to an adapter's `call` after its task has ended |

A task whose result cannot be saved ends with the outcome code `result_save_failed`. Recovering
unfinished tasks after a host restart belongs to F18.

Open the origin's discussion in the browser to see queued, active and
terminal progress. The agent's explanation is saved in the discussion and
shown under its request. Generated objects link back to that request.
The browser can reload while the host runs and continue following progress.
A new project starts with every agent turned off. Enable agents explicitly,
only for a trusted project.

### Choosing agents

The host chooses the agents in the browser. After their name and icon, the
host's join menu has a second step, **Agents**, with one tile per agent
(Claude Code and Codex): its board name, an on/off switch and its model. The
host reopens it later from their own icon in the top bar (**Next** after the
name). Guests never see this step, and `/api/agent-settings` answers only the
host's board page.

Changes take effect without a restart:

- An agent the host turns on joins the board under its name, and the next
  mention of it starts a task.
- An agent the host turns off is treated like one that was never enabled:
  mentions of it start nothing. Its participant and past answers stay.
- Renaming an agent makes it join under the new name, as a new participant.
  Mentions of the old name start nothing; renaming it back returns to the
  old participant.
- The model applies from the agent's next turn. **Default** leaves the
  model the agent's own configuration chooses.

Claude Code offers the `--model` aliases `opus`, `sonnet` and `haiku`, which
always follow the newest model of each family. Codex offers the models the
installed Codex lists through its App Server (`model/list`, hidden models
left out), so the list follows Codex updates; FRAMES passes the choice as
`model` in the thread's config. Without Codex, only **Default** is offered.

The choice is saved per project in `.frames/agents.json`, which FRAMES keeps
out of Git so that cloning a project never turns agents on:

```json
{
  "version": 1,
  "agents": {
    "claude-code": {
      "enabled": true, "name": "Claude", "model": "sonnet",
      "connectors": { "mode": "choose", "ids": ["https://docsmcp.googleapis.com/mcp/v1"] },
      "guestConnectors": { "mode": "choose", "ids": ["https://docsmcp.googleapis.com/mcp/v1"] },
      "guestWeb": false
    },
    "codex": { "enabled": false, "name": "Codex", "model": "default" }
  }
}
```

#### Web for guests

Each agent has a **Web for guests** switch, `guestWeb` in the file: off unless it
is `true`. The host's own requests may always search the web and open pages; a
guest's may only while the switch is on. The requester is decided by the host as
for [connectors](#connectors), when it launches the agent. Only the host can
change the switch.

A request without the web runs like this:

- **Claude Code** is not approved for `WebSearch` or `WebFetch`, and they are
  denied together with `Bash`, `PowerShell` and `Monitor`, since a command can
  open a page and the project's own permission rules may approve one. It is also
  denied `Edit`, `Write`, `NotebookEdit`, `SavePlugin` and `EnterWorktree`: a
  file in the project can load a hook or turn this switch on. Its only built-in
  tools are `Read`, `Glob`, `Grep`, `Skill` and `ToolSearch` (`--tools`), so it
  still reads project files.
- **Codex** gets `web_search: "disabled"` and no shell (`features.shell_tool`,
  `unified_exec`), apps (unless a connector is allowed to guests), plugins,
  browser, computer use or image viewer (`view_image`). Every MCP server in the host's Codex config is turned
  off; FRAMES reads their names with `config/read` and does not run the request
  if it cannot. The turn's sandbox is read-only and has no network, whatever the
  host's is. Codex reads files only with a shell or the image viewer, so such a
  request cannot read project files. No setting turns off its patch tool: it
  cannot write, but it still opens Windows network paths (`\\server\share`)
  ([measurement](measurements/lk-22.md)).

The shell goes too because Codex's Windows sandbox lets commands reach addresses
on this PC, the board's own local address among them, where any caller counts as
the host ([measurement](measurements/lk-22.md)).

The prompt tells the agent it has no web and no shell and cannot change files,
and why, so it says so instead of guessing.

The host's requests, a guest's with the web and a guest's without it each keep
their own session, so a guest's words are never in the memory of the host's.
Sessions kept by an earlier version are not resumed, as they may hold them.

Connectors allowed to guests are separate: a connector that reads web pages does
so whatever this switch says.

#### Connectors

Each agent also has two connector switches, **Connectors** for the host's own
requests and **Guests** for requests from the Share link. Each is `off` (the
default and what a missing entry means), `all` or `choose`. `ids` lists the
connectors ticked under `choose` and is ignored otherwise. Guests are never
offered, and never keep, more than the general switch allows: when it narrows,
guest ids it no longer allows are dropped, and when it is `off` so are the
guests. A connector that is signed out or disconnected cannot be ticked and is
never allowed, though its id stays saved.

The list comes from the agent itself: Claude Code's `claude.ai` entries in
`claude mcp list` (the id is the connector's address; plugin and local servers
are not connectors), and Codex's installed apps (`app/installed`, the id is the
app id). FRAMES keeps the answer for five minutes, asks again when the host
presses Refresh, and gives up after 40 seconds, so opening the menu never waits
for it. Only the host can read it (`GET /api/agent-settings/connectors?agent=<id>`,
add `&refresh=1` to ask again) or change the switches.

`connectorsFor(agentId, 'host' | 'guest')` on the agent settings answers which
connectors an agent may use for a requester; mentions use the same answer.

A mention uses the connectors its requester may use, chosen as
[LK-01](reviews/LK-01.md) found each agent can load them selectively, and
adds nothing while the agent's **Connectors** switch is off. The requester is
the host when the person who started the request, or the chain of agent hand-offs,
is the host's own participant, and a guest otherwise.

- **Claude Code** drops `--strict-mcp-config` when a connector is allowed, keeps
  `--setting-sources project,local`, and adds one `--settings` overlay with
  `allowedMcpServers` (`frames` and the allowed connectors' addresses) and
  `deniedMcpServers` (every other connector the agent has). It approves the
  allowed connectors' tools next to `mcp__frames` and lists the others under
  `--disallowedTools`. Every board launch also denies Claude Code's
  `Artifact*` tools (about 13k tokens a turn, [measurement](measurements/lk-claude-off-tokens.md)) and its cron, wake-up, remote-trigger,
  notification, design-sync and review-findings tools, and sets `disableBundledSkills` in the `--settings` overlay so only the guides and three built-in plugin skills are listed
  (about 5.6k, [measurement](measurements/lk-claude-launch-breakdown.md)); it denies the subagent tools `Task`, `ListAgents` and `SendMessage` (about 3.7k); it also denies `PowerShell` (about 4.0k) on a Windows host where Claude Code finds Git Bash and so has `Bash`
  ([measurement](measurements/lk-14.md)). With the [web](#web-for-guests), it approves `WebSearch` and `WebFetch` next to `mcp__frames`, so an agent can search the web and
  read a page; `Bash` is offered but not approved ([measurement](measurements/lk-21.md)).
- **Codex** adds `features.apps` and an `apps` table to the thread config: each
  allowed app is on with its tools approved, `_default` and every other
  app it has are off. Every board thread, with or without a connector, also sets
  `web_search`, over the host's own Codex setting: `live` with the [web](#web-for-guests), `disabled` without.

A request with no connector allowed, for example from a guest while guests are off,
starts exactly as it does with connectors off. A session that used other connectors is
not resumed: the next request with a different set starts a new session.

The prompt of a request on an agent whose switch is not Off adds one line. With
connectors allowed it names them, and asks the agent to name every outside change in
its reply with a link to what changed (`Edited [Q3 plan](https://…) · rewrote the intro`),
to add anything it created outside as a link card near the request, and to say nothing
about outside changes when there were none. It never asks first. With none allowed it
tells the agent to say what is missing and that the host can enable it, without working
around it. Replies show `[label](https://…)` as a link chip that opens in a new tab.
The prompt of an agent whose switch is Off has no connector words.

### Mentioning agents

Each enabled agent
joins the board as a participant, so anyone with the board link, local or
through the public link, can type `@Claude Code` or `@Codex` in a discussion.
There is no sign-in, approval or separate agent role
([what a Share-link guest can and cannot start](adr/0004-agent-tool-contract.md#what-a-share-link-guest-can-start)).
Saving a message that mentions an enabled agent starts its task, and the message
ID is the task ID.
A message goes to the first enabled agent it mentions. Each agent works through
its requests one at a time, and different agents work in parallel. The discussion
shows the request as queued, active, completed, interrupted or failed, followed by
the agent's reply or the failure.

An agent's reply can hand work to another agent. When a finished reply names
another enabled agent, such as "@Codex, illustrate this", FRAMES saves the
mention with the reply and starts that agent's task through the same queue as a
person's mention; the reply's ID is the new task ID, and the discussion shows the
second agent's answer under it. Three rules bound this:

- **Two hops.** A chain a person started allows two agent-to-agent hops: person to
  A is hop 0, A to B is hop 1, B to C (or back to A) is hop 2. A reply that would
  be the third hop is saved, and starts nothing; the discussion says "No task
  started. Agents can pass work on at most twice in a row." under it. A person's
  next message starts a chain of its own.
- **No self-start.** An agent that mentions itself starts nothing; its reply goes
  to the first other agent it names.
- **Saved, not remembered.** FRAMES reads the chain from the saved board: each
  answer is saved for the request it answered, so the count survives a restart and
  a reload. A reply saved twice, or a restarted host that sees a handed-off
  request again, never runs it a second time. Only a finished reply hands work
  over, and only a standalone `@Name` of an agent counts (an address such as
  `support@Codex.io` does not); a reply that names a person notifies no one.

The agent that receives a handed-off request sees the requester's name in
`request.from` and, as `request.handoffs`, how many agents passed it on (absent
when a person asked). At 2 its own reply cannot start another agent, and the
`images` guide tells it to say what the person should ask instead. A non-Codex
agent hands a photo or illustration to Codex by mentioning `@Codex` in its reply,
rather than asking the person to.

To discuss several objects at once, select them and choose **Discuss** on one
of them. That object is the origin, and the others go with each message as its
saved selection. Documents and images in that set become `attachments`; other
objects become `selection`. This is the attach action for a mention. Discuss
captures the set when opened; later canvas selection changes do not replace it.
Opening a discussion another way sends no selection. FRAMES sends the agent this context
([ADR 0003](adr/0003-agent-context-selection.md)):

| Field | Content |
| --- | --- |
| `request` | `id`, `taskId`, `discussionId`, `text`, `from` (the collaborator's or handing-over agent's name), `agent`, `handoffs` when agents passed the request on (1 or 2), and `replyTo` (`id`, `text`, `from`) when the request replies to a specific message |
| `origin` | Full content of the discussed object, as `read_objects` returns it; a link card's `url`, `title` and `kind` are included. For a board discussion this is `null`, and the agent reads relevant board objects through the tools. |
| `selection` | Full content of selected board objects within the budget; the rest as outline entries in `omitted`, with `truncated: true` |
| `priorObjects` | Current objects created for earlier requests in this discussion, newest first, excluding the origin and selection; up to 16,000 characters of bodies, then outline entries in `omitted`. Removed objects and work in other discussions are excluded. |
| `attachments` | Selected documents and images with Markdown or HTML `source`; the rest in `omitted` |
| `board` | `title`, `revision` and the one-line `hint` from `board_info` |

| Limit | Value |
| --- | --- |
| Selection bodies (serialized JSON) | 16,000 characters |
| An HTML card's shared values in a mention body | 2,000 characters of JSON; `read_objects` returns more |
| Attachments per mention | 4 |
| Source per attachment or document origin | 20,000 characters, with `truncated: true` |
| Board hint | 4 section names of up to 32 characters each, plus counts |

A whole payload stays under 120,000 characters as the prompt carries it, with
every `<` escaped. When it would not, prior object bodies move to `omitted` first, then attachments, then
selected bodies, and finally the origin's source is cut, each marked
`truncated: true`. The hint stays under 240 characters. Tests assert both bounds. On a 600-object board with 30 sections and a
100-object selection, each payload measured about 25,000 characters, and
repeated mentions stayed the same size. The board tool page sizes above stay
as they are: with them, a single outline or search page of that board
fits in one tool result. Earlier turns, the rest of the board and project files are never
sent. The agent reads more with `board_outline`, `search_board` and
`read_objects`, and reads project files with its own tools.

The adapter starts each run with `frames mcp --name <agent>` added for that
run only: Claude Code receives `--mcp-config` and permission to use the
`mcp__frames` board tools and, with the [web](#web-for-guests), `WebSearch` and `WebFetch`; Codex receives `web_search` and a thread `config` with an
`mcp_servers.frames` entry whose tools are approved
(`default_tools_approval_mode: "approve"`). Both also get FRAMES's [guides](adr/0006-agent-guides.md): Claude Code receives `--plugin-dir .frames/guides`,
and Codex receives a `skills/extraRoots/set` request for `.frames/guides/skills` before its thread starts,
so each finds them as skills. The prompt lists them by name and one line, and `read_guide` opens the same text.
Claude Code also receives `--strict-mcp-config --setting-sources project,local` (without strict mode while connectors are allowed, see [Connectors](#connectors)), so a mention loads only FRAMES's board tools and guides and the project's own settings (`.claude/settings.json` and `.claude/settings.local.json`), not the host's personal Claude settings, MCP servers, plugins or skills (about 25k fewer tokens per turn; [RS-01](reviews/RS-01.md#the-same-bench-with-lean-claude-flags)). Settings that exist only in the host's `~/.claude/settings.json` no longer reach mentions, including `env` such as `ANTHROPIC_API_KEY`, `ANTHROPIC_BASE_URL`, Bedrock or Vertex, and `apiKeyHelper`: a host that signs in through those should set them in the shell environment instead, while a normal Claude login is unaffected. Neither agent's configuration
files, project tools or other permission rules change. Approval is not
pre-granted for anything else, so Claude Code's request that would need it fails with
`permission_denied` or `interaction_required`, and Codex, which runs with `approvalPolicy: "never"`, has it denied and finishes (`permission_required` only if it asks anyway). Codex
skips automatic loading of repository guidance for mentions. The prompt asks
the agent to consult applicable guidance when the request requires project files.

The prompt asks the agent to pass the task ID on every board write and to use
`update_objects` on the original object for rewrites, corrections and summaries
of its text. Changes to human-authored text open the review in the discussion.
New objects carry an **Agent request** link back to the request. Board-only
requests use the board tools. A missing
tool or a denied permission ends the task with that failure shown under the
request. A refused stale write returns `stale` to the agent, which can read
again and retry or report it in its reply. FRAMES does not substitute a service of its own.
A mention run may take up to ten minutes.

The deterministic browser test is
[`tests/browser/mentions.spec.ts`](../tests/browser/mentions.spec.ts). To run
the live remote smoke test, use a host that is signed in to Tailscale Funnel,
Claude Code and Codex. It publishes a Funnel link while it runs, and a remote
browser mentions both agents through that link:

```powershell
npm run build
$env:FRAMES_TEST_FUNNEL = '1'; $env:FRAMES_LIVE_MENTIONS = '1'
npx playwright test tests/browser/mentions-live.spec.ts
Remove-Item Env:FRAMES_TEST_FUNNEL, Env:FRAMES_LIVE_MENTIONS
```

The fixed inputs and executable examples are in
[`tests/agent-sessions.test.ts`](../tests/agent-sessions.test.ts) and
[`tests/browser/agent-sessions.spec.ts`](../tests/browser/agent-sessions.spec.ts).
After `npm ci`, run `npm run build`, then
`npx vitest run tests/agent-sessions.test.ts` and
`npx playwright test tests/browser/agent-sessions.spec.ts`.

### Run records

Each agent task leaves one file in `.frames/runs`, named `<time queued>-<agent>-<task ID>.json` and written when the task ends, also when it fails. It is host state and git-ignored. The host keeps the newest 200. It holds sizes, names and numbers, never a document, a prompt, an environment, the agent secret or a token. Credentials in commands and headers are hidden, the project folder shows as `<project>` and the home folder as `~`. Each list stops at 500 entries (`omitted` counts the rest); a temporary file left by a dead write is removed after 5 minutes. Samples: [Claude Code](reviews/ag-31/claude-S6-image.json), [Codex stopped by its usage limit](reviews/ag-31/codex-S1-usage-limit.json).

| Field | Content and source |
| --- | --- |
| `agent`, `product`, `taskId`, `request` | Name on the board, product, task, origin type, characters of instructions and of context |
| `settings.asked` | The host's model, effort and Fast choice; left out when the agent's own applies |
| `settings.applied` | What the agent reported. Claude Code: model (`init`), Fast state and why it is off (`fast_mode_state`, `fast_mode_disabled_reason`); it reports no effort. Codex: model, effort, service tier, approval policy and sandbox from the `thread/start` reply |
| `times`, `durationMs` | Queued, started, process spawned, first output, ended |
| `usage` | Tokens, `costUsd` (Claude Code only), turns, the agent's own durations. Codex counts cached tokens inside `inputTokens`, and counts the whole thread |
| `rateLimits` | Usage windows with `usedPercent` and `resetsAt` (Claude Code `rate_limit_event`, Codex `account/rateLimits/updated`) |
| `boardCalls` | Each board tool call, measured at `/api/agent/call`: `tool`, `argChars`, `resultChars`, `status`, `errorCode`, `latencyMs` |
| `nativeTools`, `toolSearches`, `guides` | The agent's own tools with the file, command or pattern (160 characters), ToolSearch lookups, guides opened by `read_guide`, the `Skill` tool or reading a guide's `SKILL.md` |
| `approvals` | `denied` (Claude Code went on) or `stopped` (Codex asked for approval and the task stopped), with the tool and what it tried |
| `outcome` | `status`, FRAMES `code`, `explanationChars` (the size of the reply FRAMES posted; the text can quote the board, so it is not kept) and `agentError`: the agent's own `category`, `status` and `messageChars`; its `message` only when it is a known one such as a usage limit, since other text can echo the board |

### Claude Code on Windows

Install the native Claude Code executable on the host PATH and verify the
existing login with `claude auth status`. Run `frames --local` from the
trusted project folder and turn Claude Code on in the host's
[Agents step](#choosing-agents). The integration uses Claude Code's
[programmatic CLI](https://code.claude.com/docs/en/headless) and requires a
version with `--permission-prompts none` (verified with 2.1.334).

In the browser, start a discussion on a board object and save a message for
each test request. From PowerShell in the project folder, use the local URL
printed by FRAMES to look up the IDs in `(Invoke-RestMethod "${url}api/board").discussions`
and submit the chosen message:

```powershell
$url = 'http://127.0.0.1:PORT/'
$secret = (Get-Content .frames/agent-secret -Raw).Trim()
Invoke-RestMethod "${url}api/agent/tasks" -Method Post -ContentType 'application/json' `
  -Headers @{ Authorization = "Bearer $secret"; 'X-Frames-Agent' = 'Claude Code' } `
  -Body (@{
    discussionId = 'SAVED_DISCUSSION_ID'
    requestId = 'SAVED_MESSAGE_ID'
    payload = @{ scenario = 'discussion' }
  } | ConvertTo-Json)
```

| Scenario | Result |
| --- | --- |
| `discussion` | Asks Claude Code to reply with a token for the discussion without using tools or editing files. |
| `resume` | Asks Claude Code to recall that token in the same session. Use the same agent name and a new saved message. |
| `write` | Explicitly asks Claude Code to create `frames-claude-smoke.md` using its native Write tool if the file is absent. Use a disposable project. |

The discussion shows task progress and the attributed reply or failure.
FRAMES starts Claude Code with a new session ID, sends the fixed request on
stdin, and accepts a result for that session. Later requests launch the CLI
with `--resume`. A conversation ID by itself cannot deliver a request.
If Claude Code cannot resume the session, that request fails with
`session_unavailable` and the next one starts a new session, as with Codex.
The binding exists for the life of the host. Start a new discussion test
after restarting FRAMES. FRAMES accepts only the scenario field and uses
fixed prompts without conversation text from the board.

Claude Code uses the host login and the project's configured tools, settings, and
permission rules; mentions do not load the host's personal Claude settings, MCP servers or skills. Headless mode skips its workspace trust prompt, so enable
it only for projects whose local configuration and hooks you trust. The
project is the CLI's working directory. The process has the host user's
filesystem access. Any tool request that would need interactive approval
is denied in the headless run. FRAMES records a reported denial as
`permission_denied`. The write test reports `fixture_exists` if its file is
already present and `write_not_completed` if Claude Code fails to create the
expected contents. A missing executable produces `runtime_unavailable`.
Sign-in or other CLI failures appear as `runtime_error`, and a run exceeding
two minutes reports `runtime_timeout`.

To run the live browser smoke test with the existing host login:

```powershell
npm run build
$env:FRAMES_LIVE_CLAUDE = '1'
npx playwright test tests/browser/claude-code.spec.ts
Remove-Item Env:FRAMES_LIVE_CLAUDE
```

The test uses a disposable project and its own Claude Code permission
rules to verify a discussion reply, session resume, an allowed write, and
a denied write. The deterministic tests run with
`npx vitest run tests/claude-code.test.ts tests/agent-sessions.test.ts`.

### Codex on Windows

Install Codex on the host PATH and verify the existing login with
`codex login status`. The native executable and the Windows npm installation
are supported. From a trusted project, run `frames --local` and turn Codex on
in the host's [Agents step](#choosing-agents).

Use the same PowerShell request above with `X-Frames-Agent` set to `Codex`
and a separate saved discussion message for each scenario.

| Scenario | Result |
| --- | --- |
| `discussion` | Posts a Codex-generated token to the discussion. The prompt asks for a reply without tools or file edits. |
| `resume` | Recalls the previous token using the same agent name while the FRAMES host is running. |
| `write` | Asks Codex to create `frames-codex-smoke.md` with its native file edit tool if the file is absent. Use a disposable project. |

The adapter launches the [Codex App Server](https://developers.openai.com/codex/app-server/)
over stdio in the project directory. It starts a dedicated thread with
`thread/start`, sends each fixed prompt with `turn/start`, and reloads
that thread with `thread/resume` on subsequent requests. The binding is
kept in the FRAMES host's memory. After restarting FRAMES, run a new
discussion request. The payload accepts only the scenario field.

Codex loads the host account, tools, and permission settings. The adapter
passes the working directory and `approvalPolicy: "never"` on `thread/start`
and `thread/resume`, and leaves the sandbox to Codex: a command that would
need approval is denied, Codex says so, and the request finishes. If Codex
still requests an approval or other client interaction, FRAMES ends that
unattended request. The discussion shows the status and failure
explanation. The progress endpoint exposes the codes `permission_required`
and `interaction_required`, as well as `runtime_unavailable`
for a missing executable, `session_unavailable` for an unavailable binding,
`runtime_error` for launch or sign-in failures, and `runtime_timeout` after two
minutes. If Codex cannot reload a thread, send a new discussion request to
start a fresh binding. A write reports `fixture_exists` when the file is already present
and `write_not_completed` when the expected file does not appear.

The live browser smoke uses the existing Codex login. Run the write
scenario under a project already trusted in Codex. The test creates a
disposable subfolder with native workspace-write configuration and checks
the discussion reply, token recall, and file contents.

```powershell
npm run build
$env:FRAMES_CODEX_TRUSTED_PROJECT = 'C:\path\to\trusted-project'
$env:FRAMES_LIVE_CODEX = 'write'
npx playwright test tests/browser/codex.spec.ts
Remove-Item Env:FRAMES_CODEX_TRUSTED_PROJECT
```

To verify the approval outcome, run the same browser smoke where the host's
native policy prompts for approval on a file edit in the test project.

```powershell
$env:FRAMES_LIVE_CODEX = 'approval'
npx playwright test tests/browser/codex.spec.ts
Remove-Item Env:FRAMES_LIVE_CODEX
```

The deterministic lifecycle and approval tests run with
`npx vitest run tests/codex.test.ts tests/agent-sessions.test.ts`.

Object names: `add_objects`, diagram nodes and `update_objects` accept `name` (up to 120 characters). Set it to an empty string to restore the automatic name. Outline titles and the `title` on read objects resolve the same name shown in discussions. Custom names are stored on the object and use ordinary field revision conflict protection.
