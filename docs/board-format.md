# FRAMES working document, versions 1 and 2

The working file is `<project>/.frames/board.json`, UTF-8 JSON with `format: "frames-board"` and `version` 1 or 2. A board is version 2 once its history holds an [`order-change`](#order-changes) effect, and version 1 until then; this FRAMES opens both. This is the production semantic boundary; no React Flow nodes, measurements, selection flags or callbacks are persisted. The portable [`.frames` archive](archive-format.md) carries this model and its assets, not a second feature-specific document.

## Tracking assets in Git

Add these rules to the project repository's root `.gitattributes` before staging files from `.frames/assets/` or portable `.frames` archives.

```gitattributes
**/.frames/assets/** -text
*.frames -text
```

Git preserves the original bytes on staging and checkout, including text-based assets such as SVGs when `core.autocrlf` is enabled. If Git has already changed an asset's bytes, restore the original before staging it again.

## Board

| Field | Meaning |
| --- | --- |
| `id`, `title` | Stable board identity and editable board name (initially the project-folder name) |
| `revision`, `orderRevision` | Committed history position and last stacking-order write |
| `createdAt`, `updatedAt` | UTC ISO timestamps |
| `ownerId`, `participants` | Persistent actor identities and attribution, including Host and browser collaborators |
| `objects` | Addressable semantic board objects |
| `order` | Object IDs, back to front; contains every active object exactly once |
| `connections` | Connectors between objects, back to front |
| `assets` | Original image, Markdown, and HTML files the board references, keyed by content hash |
| `discussions` | The board discussion and conversations started from board objects. Absent in boards saved before discussions existed. |
| `folders` | Shared folders of the Discussions list, in the order they were made. Absent in boards saved before folders existed. |
| `tombstones` | Removed object identities and their removal revisions; normal creation cannot reuse them |
| `history` | Ordered, attributed semantic changes |
| `extensions` | Integration metadata |

Unfamiliar fields are retained at the root and inside objects, content, geometry, style, provenance, actors, assets and history. Edits merge known semantic fields into the existing record; they do not rebuild the document from visible canvas objects. Unknown object types retain their common content/geometry and render with the basic object adapter.

Board renames use `set-title` with `title` and `expected` (the revision of the last `title` history effect, or zero before any rename). The authority validates the name and rejects stale writes. Each accepted rename records a `title` effect with before/after values and the author, and participates in Undo/Redo. Older boards need no additional fields.

## Object

Objects may carry `name` (a custom name, up to 120 characters; empty or absent restores the automatic name) and `nameNumber` (an authority-assigned positive number). `name` participates in field revisions, attribution, conflict resolution and undo. Numbers are retained in creation history and never reused after deletion. Older objects resolve their number from creation history. Automatic names use the file name for assets, the first line of text (up to 40 characters), or the type and number.

```json
{
  "id": "object-example",
  "type": "note",
  "content": { "text": "A note" },
  "geometry": { "x": 100, "y": 100, "width": 240, "height": 180, "rotation": 0 },
  "style": { "fill": "#f6e8a6", "stroke": "transparent", "color": "#26382f" },
  "incarnation": 1,
  "revision": 1,
  "versions": { "text": 1, "geometry": 1, "style": 1 },
  "provenance": {
    "createdBy": "actor-example",
    "createdAt": "2026-11-28T00:00:00.000Z",
    "updatedBy": "actor-example",
    "updatedAt": "2026-11-28T00:00:00.000Z"
  }
}
```

Types are `note`, `text`, `shape`, `sticker`, `image`, `document`, `link`, `group`, `section` and `stroke`. Geometry uses canvas coordinates, unrotated box size and clockwise degrees around the box center. Rotation is normalized to `[0, 360)`. Geometry is one semantic field, preventing partially applied position/size/rotation changes. Content text and style have separate field revisions, so an independent text edit can coexist with a movement prepared against the earlier geometry revision. Geometry/style updates preserve their unfamiliar nested fields. Optional style fields `textStyle` (`default`, `regular`, `bold`, `italic`, or `bold-italic`) and `textSize` (an integer from 8 to 96 canvas pixels) apply to editable object text. Text boxes also support `textAlign` (`left`, `center`, `right`, or `justify`) and `textOpacity` (an integer from 0 to 100). The existing `color` field supplies its text color. Without the optional fields, each object uses its existing text defaults. Optional `style.fillTransparency` (an integer from 0 to 100) makes the fill that percent see-through; without it the fill is solid.

Object identities are stable across saves and restarts. `incarnation` identifies creation; `revision` tracks the latest object write. Per-field versions protect changes from stale writers and provide the ownership information needed by subsequent conflict and task-undo slices.

## Shapes

A `shape` object names its outline in `content.shape`: `rectangle`, `circle`, `pill`, `diamond`, `rounded`, `hexagon`, `parallelogram`, `cylinder`, `horizontal-cylinder`, `document`, `cloud`, `person` or `table`. The outline stretches to the object's width and height and uses its style's `fill` and `stroke`; `content.text` is its label. The list is `SHAPE_KINDS` in `src/domain/board.ts`. A shape without a kind, or with one this version does not know, draws as the rounded square shapes had before kinds existed and keeps its saved kind.

A `sticker` stores its Unicode emoji sequence in `content.text`. The client renders that sequence as an emoji glyph sized to fit the object's geometry.

A `table` keeps its cells in `content.text` as a Markdown table whose first row is the header:

```markdown
| Name | Owner |
| --- | --- |
| Host | Ana |
```

Inside a cell, `|` and `\` are escaped with `\` and a line break is written `<br>`. Text that is not a Markdown table, such as a table saved before cells existed, shows as the first cell of a two-by-two table and becomes a Markdown table on the next cell edit. Reading and writing live in `src/client/table.ts`.

## Pen strokes

A `stroke` object stores its freehand path in `content.points`, an ordered array of 2 to 8192 `[x, y]` pairs. Coordinates range from 0 to 1 relative to the object's unrotated box. The renderer draws a smooth vector curve in `style.stroke`. Optional `style.strokeWidth` sets its width in canvas pixels (integer 1 to 32), and `style.strokePattern` is `solid`, `dashed`, or `dotted`. A stroke with no saved width or pattern uses 3 pixels and a solid line. Pen strokes use empty `content.text` and retain their point data when moved, resized or copied.

## Links

A `link` object holds a web address and the preview the host saved when the link was added. Its `content.text` is the card's title.

```json
"content": {
  "text": "Q3 roadmap",
  "url": "https://example.com/roadmap",
  "preview": { "status": "ready", "site": "Acme Docs", "description": "What ships, and when.", "image": "<sha256>", "icon": "<sha256>" }
}
```

`url` is an `http` or `https` address of up to 2,048 characters with no spaces. `preview.status` is `ready` (the page was read), `sign-in` (the page answered 401 or 403, or sent the host to a login page; `text` is the kind recognized from the address, such as "Google Doc", or the host) or `unavailable` (the host refused the address or could not read the page; `text` is the host). `site` (1 to 120 characters) is the site name or host. `description` (up to 500 characters), `image` (the page's picture) and `icon` are optional; the last two are IDs of image assets registered on the board, which `GET /api/assets/<id>` serves to every viewer. `text`, `url` and `preview` are separate fields with their own revisions, so a refresh is two ordinary field writes.

Supported YouTube videos can also save `preview.channel` (up to 200 characters) and `preview.durationSeconds` (a positive integer). When the video page lacks its title, channel or thumbnail, the host can look up the public preview through YouTube oEmbed within the same fetch budget. The card uses its saved geometry for the expanded or compact layout, and resizing it keeps the layout's proportions. Whether a card is open live belongs to the viewer and is never saved. Its size is the board's: a live video is the saved width at 16:9 under its own bar, and resizing a live card writes the new `geometry` for everyone. A live card narrower than 320 (or, for an embed that is not a video, shorter than 200) shows at 500 wide until someone resizes it, and saves nothing.

The host fetches a link once, through `POST /api/link-preview` with `{ "url": "…" }`, which answers `{ text, status, site, description?, image?, icon?, channel?, durationSeconds? }` with the pictures already stored as assets; the browser then creates the object and registers them in one change. A cover is saved as a WebP, scaled down only as far as still fills the default card's picture at the largest zoom on a 2x screen (1200 × 945 pixels), never enlarged, at most 4096 pixels on a side, turned upright, with its transparency and colour profile kept. The cover stays as the site sent it when it is animated (GIF, WebP or PNG), an SVG, or the smaller version would save under 10% or 1 KB, and a file that is not a decodable picture, or has over 50 million pixels, gives a card without a cover. Icons are saved as sent, and boards saved before this keep their JPEG and PNG covers. Guests see the saved preview and fetch nothing. The host never connects to a loopback, link-local, private (10/8, 172.16/12, 192.168/16), shared (100.64/10) or unspecified address, whether written as an address or reached by a name or a redirect, and gives up after 6 seconds. Redirects are followed up to five times, with no other size or image-type limit. Refresh in the object menu fetches the address again and writes `text` and `preview`. A link an agent adds with `add_objects` is saved without a fetch: its `preview` is `{ "status": "unavailable", "site": "<host>" }` until a person refreshes it ([agent tools](agent-tools.md#objects-in-tool-input)).

## Groups and sections

`group` and `section` objects are containers. Any object may set `parent` to a container's ID; containers may nest. A missing or `null` parent means the object sits directly on the canvas. A contained object's `x`/`y` are relative to its container's top-left corner, so moving a container changes only the container. Container rotation is kept but does not rotate its contents; the editor does not offer it. The authority rejects a parent that is missing, is not a container or would create a cycle, and rejects removing a container that still holds objects. `parent` has its own field revision; objects saved before containers existed have neither, and their parent revision is their `incarnation`.

A section's `content.text` is its title. Groups have no text.

## Connectors

```json
{
  "id": "connector-example",
  "ends": {
    "source": { "objectId": "object-a", "handle": "right" },
    "target": { "objectId": "object-b", "handle": "left" }
  },
  "label": "depends on",
  "style": { "stroke": "#4f6357", "arrow": "end" },
  "incarnation": 3, "revision": 3,
  "versions": { "ends": 3, "label": 3, "style": 3 },
  "provenance": { "createdBy": "…", "createdAt": "…", "updatedBy": "…", "updatedAt": "…" }
}
```

A connector binds to object identities and a side (`top`, `right`, `bottom`, `left`), never to coordinates, so it follows its objects as they move. `arrow` is `none`, `end` or `both`; labels hold up to 1,000 characters. `ends`, `label` and `style` have separate field revisions. Every connector must join two different objects on the board: removing an object requires removing its connectors in the same change. Connectors and objects share one identity and tombstone space. Connectors attach to the sides of an object's unrotated box.

## Discussions

```json
{
  "id": "discussion-example",
  "origin": { "objectId": "object-example", "incarnation": 1, "type": "note" },
  "createdBy": "actor-example", "createdAt": "2026-11-28T00:00:00.000Z",
  "messages": [
    { "id": "message-example", "text": "Can @Collaborator 2 check this?", "mentions": ["actor-two"],
      "authorId": "actor-example", "createdAt": "2026-11-28T00:00:00.000Z" }
  ]
}
```

The board discussion has origin `{ "objectId": null, "incarnation": 0, "type": "board" }`. The first message creates it, and subsequent posts append to the same discussion. An object discussion binds to its origin's object identity and incarnation, never to a position, so moving the origin changes nothing. Removing the origin keeps the discussion: the object's tombstone and the history entry that removed it say who removed it, when, and what it held. Messages are only added, never edited, and leave only with their whole discussion, so concurrent replies never conflict; each holds 1 to 10,000 characters. `mentions` lists the IDs of the participants the text addresses as `@Name`; on an agent's answer it lists only agents, and the answer starts the first other agent named as a task (see [mentioning agents](agent-tools.md#mentioning-agents)). An optional `selection` lists up to 100 IDs of the other board objects selected when the message was sent; a mentioned agent receives them as context. It holds board IDs only, never file paths. An optional `area` is part of the board the sender circled: `points`, the loop as 3 to 64 `[x, y]` pairs in board coordinates (the browser simplifies what was drawn), and `objectIds`, the 1 to 500 objects that were mostly inside it, a pen drawing counting by its line. The loop is not an object: nothing is drawn on the board for it. An ID may name an object removed since. A mentioned agent receives the circled objects' names and can see the area with `view_object` on the message ID. Messages without `area` are unchanged. The authority stamps `createdBy`, `authorId` and the times. Discussions, messages, objects and connectors share one identity space. `replyTo`, when present, is the ID of an earlier message in the same discussion. `reactions` stores each emoji with the IDs of its reactors. It is absent when there are no reactions. `suggestions`, present only on an agent's answer, lists 1 to 3 quick replies the agent offered with the `suggest_replies` tool: distinct, trimmed, on one line, of up to 40 characters each and without `@`. The browser shows them as buttons under the answer until anyone replies to it; a click posts the option as the clicker's reply that mentions the agent. Only an agent's message may carry them, and a message saved without them is unchanged.

Collaborators can archive, restore and delete object discussions; the board discussion always stays. `archived`, present only on an archived object discussion, records who archived it and when as `{ "by": "<participant ID>", "at": "<time>" }`. A new message does not change it; the browser restores the discussion when someone writes in it. Deleting a discussion removes it and its messages from the board for everyone, and their IDs join the tombstones so they are never reused. History entries keep what was posted; the deletion's own entry records the discussion without its messages.

### Folders

```json
{ "id": "folder-example", "name": "Website", "createdBy": "actor-example", "createdAt": "2026-12-22T00:00:00.000Z" }
```

`folders` groups conversations in the Discussions list, the same for everyone on the board. A folder holds a name of 1 to 60 characters on one line, trimmed. A board holds up to 100 folders, and a folder's ID joins the tombstones when it is deleted, so it is never reused; folders, discussions, messages, objects and connectors share one identity space. An object discussion sits in a folder when its `folderId` names one; without `folderId` it is loose in the list. The board discussion never has one, and an archived conversation or one about a removed object shows under Archived whatever its `folderId`, going back to its folder when restored. A conversation moves as a whole: the browser sends one `move-discussion` for each discussion started from the same object.

Anyone who may discuss may make, rename and delete folders and file conversations; a guest who has not joined may do none of it. Deleting a folder deletes no discussion, message or archive state: each of its discussions loses `folderId` in the same change. Folder changes are not reversible through Undo and Redo, like other discussion changes. Which folders a person has open is theirs alone and lives in that browser, never in the board. Concurrent edits settle without a clock: the last folder name saved wins, and a rename, delete or move aimed at a folder someone just deleted is refused with HTTP 409 and "This folder is not on this board.", leaving the conversation where it was. Agents neither read nor change folders; they see each discussion as before.

## Images, documents and assets

An `image` object names its file in `content.assetId`. The file lives at `.frames/assets/<sha256>.<ext>` with its original bytes:

```json
"assets": {
  "<sha256>": { "id": "<sha256>", "mediaType": "image/png", "size": 48213, "name": "diagram.png",
    "path": "assets/<sha256>.png", "provenance": { "createdBy": "…", "createdAt": "…" } }
}
```

The ID is the SHA-256 of the bytes, so identical bytes share one asset record and its media type is fixed at registration. `path` is relative to `.frames` and is derived from the ID and type. `name` keeps only the file name. Accepted types are PNG, JPEG, GIF, WebP, SVG, Markdown (`text/markdown`, stored as `.md`), and HTML (`text/html`, stored as `.html`), up to 25 MB.

`POST /api/assets` accepts raw bytes with the file's `Content-Type` and an optional URL-encoded `X-Frames-Asset-Name`. It stores the file and returns `{ id, mediaType, size, name }`. The file becomes part of the board through an `asset` command, usually in the same change that creates the board object. The host verifies the file size and hash before committing the command. Before a guest has joined, the only file they need is their icon, so the host takes one PNG, JPEG or WebP up to 2 MB from them and holds it in `.frames/join-uploads/`, apart from the board's files. A cookie has one such file at a time: its next upload replaces it. All cookies together have at most 20 MB, past which the upload answers 429; a file left unused for a minute is removed when the next one arrives, and after a restart the first such upload removes all that were left. The save that joins moves the file into `.frames/assets/`; a refused save leaves it where it is. The host and joined guests have neither limit. `GET /api/assets/<id>` returns the exact bytes of a registered asset with a sandbox policy. HTML source is served as an attachment. Adding `?download` sends the registered asset name in the attachment header.

A `document` object has a source asset ID in `content.assetId` and its file name in `content.text`. The asset's media type selects the renderer. For Markdown, `content.images` maps each image path as written in the Markdown to the image asset it shows.

```json
"content": { "text": "findings.md", "assetId": "<sha256 of findings.md>", "images": { "figures/chart.png": "<sha256 of chart.png>" } }
```

Every asset a document names must be registered on the board. A Markdown document shows up to 500 images, each path up to 1,000 characters. The canvas renders Markdown as static content, links open only `http`, `https` and `mailto` addresses, and images load only through `content.images`. HTML markup in Markdown shows as text.

An HTML document can omit `content.images`. When it has one, the map names the pictures its markup shows: an `<img src>` equal to a key shows that image, up to 500 PNG, JPEG, GIF or WebP files. The host writes them into the card's static preview (`GET /api/assets/<id>/preview?card=<object id>`) and its running app as `data:` addresses when it serves them; the stored source is not changed. Browser uploads and agent attachments register assets through the same board commands. `GET /api/assets/<id>/preview` decodes a registered HTML file using its encoding declaration or UTF-8 by default and serves a static projection for a sandboxed frame. The preview supports semantic HTML, embedded CSS, basic inline SVG, and embedded PNG, JPEG, GIF, and WebP images. Its policy blocks scripts, network loads, navigation links, and form submission; [HTML apps](#html-apps) run the original file on request. Download preserves the uploaded source.

Editing a Markdown document uploads its revised UTF-8 bytes, which may be empty. One board save registers the immutable asset and updates the existing document's `content.assetId` using the revisioned `assetId` field. For documents saved before this field had a revision, its starting revision is the object's incarnation. The attributed history entry records the old and new asset IDs, and the board retains both assets. Download uses the current saved asset and the document's file name.

Images dropped onto a Markdown document, or pasted while it is the only selected object, show where its Markdown names them by file name, ignoring case; other images are added as their own objects. One board save registers the image assets and sets the document's complete `content.images` map using the revisioned `images` field, which only documents have. Its starting revision is also the object's incarnation.

## HTML apps

HTML cards run their scripts ([ADR 0005](adr/0005-html-cards-run-scripts.md)). A card shows the static preview until a collaborator presses **Run**, and **Stop** returns it to the preview. Running affects only that collaborator's browser and doesn't change the board.

`GET /api/html-apps/<objectId>/<incarnation>/<assetId>` serves the card's original HTML, decoded like the preview, inside a small bootstrap page. The address works only while that object, at that incarnation, shows that HTML asset, and for any browser, including a guest who has not joined or has no cookie; such a guest runs the card read-only. The response policy:

- sandboxes the page with scripts and forms allowed, but no same-origin access, so the app cannot read the board, its cookie or other host endpoints;
- allows only inline and `data:`/`blob:` scripts, styles, images, fonts and media, and blocks workers, navigation of the board and form submission;
- blocks all network connections, WebRTC included, through `Connection-Allowlist`, and turns off camera, microphone, location, clipboard and similar device permissions.

The bootstrap parses the app only after the browser reports that it enforces the network block. Otherwise the card asks for an up-to-date browser such as Edge or Chrome. The app's source is unchanged, and Download still returns the uploaded bytes.

The app's `localStorage` is replaced by card storage: one key-value store per collaborator per card, up to 48 KB of JSON. Each change is posted to the board page, which saves it with `PUT` to the same address, with the `X-Frames-Board` header and an increasing `X-Frames-App-Revision`. The host keeps the highest revision, so late or reordered saves from reloads and other tabs can't roll state back. A save the host hasn't confirmed is kept in the tab's session storage and sent before the app runs again. Card storage lives in `.frames/app-storage/<participant>/<card>.json`, where `<card>` hashes the board, object, incarnation and asset IDs. It is not part of `board.json`, history or undo, and replacing the card's file or recreating the card starts with empty storage.

Everyone running a card also shares one live store, `shared` in the app, with the card's object and incarnation as its scope. The source can change without losing it. Removing the card deletes it, and undoing the removal brings the card back with an empty store. Its API is `shared.get(key)`, `shared.get()` (`{ keys, owned }`, `owned` mapping participant IDs to their own values), `shared.set(key, value)`, `shared.mine.set(value)`, `shared.onChange(listener)`, `shared.me` (`{ id, name, icon }`, or `null` for someone who cannot write) and `shared.people` (name and icon of each owner and of the reader). A missing value removes the key.

- Writes go key by key and the last write wins. Only a joined collaborator writes, and only their own value through `mine`; a guest who has not joined reads. Agents read it through [`read_objects`](agent-tools.md); they never write it.
- The board page relays: the app posts a write, the page sends `POST` to `/api/html-apps/<objectId>/<incarnation>/<assetId>/shared` with the `X-Frames-Board` header and the body `{ "key": "…", "value": … }` or `{ "mine": true, "value": … }`, and the host answers with the new state or an error (400 not valid, 403 not joined, 413 over the limit, 429 too frequent) that the write's promise rejects with. The same address answers `GET` with `{ revision, keys, owned, me, people, canWrite, tag }`, or 204 when `?after=<tag>` is current; `tag` changes with the values and with what the card learns about people.
- Every answer to `GET /api/board` carries `X-Frames-Shared`, a version that changes after each write, each host start and each board change, since a new participant or a rename changes what a card shows. A board page whose cards are running reads each card again when it changes, so a vote shows in every running copy within about a second. A card's writes from one page go to the host one at a time, in order.
- Limits: 64 KiB of JSON per card, counting keys and owned values, and 10 writes a second for each participant in each card. The host drops what exceeds either and says why.
- The store is board data, not history or undo: `.frames/shared-state/<card>.json`, one file for each card (`<card>` hashes the board, object and incarnation), written atomically, with the object ID, incarnation, a revision and the entries. `.frames/.gitignore` does not list it, so it is committed, and a [`.frames` archive](archive-format.md#version-2-shared-data-of-html-cards) carries the data of every card on the board.
- The app gets the participant's ID, name and icon and those of the owners of values, and no cookies, agent secret, board contents or network.

## Commands and history

`POST /api/commands` accepts `{ "id": "unique-request-id", "commands": [...] }`. These are the host's internal operations; agents use [the agent tools](agent-tools.md), whose `apply_changes` accepts most of them.

| Command | Payload |
| --- | --- |
| `create` | New semantic `object` |
| `set` | `objectId`, `field` (`text`, `geometry`, `style`, `parent`, plus `shape` for shapes, `assetId` for images and documents, and `images` for documents, plus `crop` for images), `value`, `expected` field revision, `incarnation` |
| `delete` | `objectId`, `expected` object revision, `incarnation` |
| `order` | Complete back-to-front `order`, `expected` order revision |
| `asset` | Uploaded `asset` (`id`, `mediaType`, `size`, `name`); a no-op when already registered |
| `connect` | New `connection` (`id`, `ends`, `label`, `style`) |
| `set-connection` | `connectionId`, `field` (`ends`, `label`, `style`), `value`, `expected` field revision, `incarnation` |
| `disconnect` | `connectionId`, `expected` connector revision, `incarnation` |
| `discuss` | New `discussion` (`id`, `objectId` of an object on the board or `null` to post to the board discussion, first `message` with `id`, `text`, `mentions`, optional `selection`, `area` and `replyTo` when appending to the board discussion) |
| `reply` | `discussionId`, new `message` (`id`, `text`, `mentions`, optional `selection`, `area` and `replyTo`) |
| `react` | `messageId`, `emoji`, the saving `participantId`, and `active` to add or remove that participant's reaction |
| `archive` | `discussionId` of an object discussion, and `archived` to archive or restore it |
| `delete-discussion` | `discussionId` of an object discussion to delete for everyone |
| `create-folder` | New `folder` (`id`, `name`) |
| `rename-folder` | `folderId`, new `name` |
| `delete-folder` | `folderId`; its discussions leave it and stay |
| `move-discussion` | `discussionId` of an object discussion, and `folderId` of the folder to put it in or `null` to take it out |
| `rename` | `participantId` of the participant saving, new `name` |
| `icon` | `participantId` of the participant saving, new `icon` ID, and optionally `ifFree: true` |

The authority validates all preconditions before applying a batch. If any field is stale, the entire human save is rejected with HTTP 409 and local edits remain unconfirmed. A request ID already in committed history returns the current confirmed board to the same participant, allowing a lost acknowledgement to be retried safely. The browser retains its original request ID and payload for such retries. Edits made during an in-flight save can be reapplied over newer snapshots when their targets are unchanged by other commits.

Each committed request records one history entry: request identity, revision, actor ID, timestamp, the agent's `taskId` when it gave one, and canonical `effects`. Agent writes also carry the request fingerprint and original tool result for retries. Effects identify object, field, order, connector, connector-field, asset, discussion, message, reaction, folder and participant targets, before/after cells, prior revision and object incarnation where relevant. A cell distinguishes an absent value from an existing value. Automatic order changes from creation/deletion are effects too (see [Order changes](#order-changes)). Object provenance and field clocks are updated by the authority, not accepted as a client-supplied identity override.

### Order changes

An `order-change` effect holds only the objects that left their place in the stack: `before` lists where they were, `after` where they are, each as `[position, object ID]` pairs with rising positions, back to front from 0. Every other object keeps its place relative to the rest. Bringing the first of three objects to the front is:

```json
{ "target": "order-change", "before": { "exists": true, "value": [[0, "note-a"]] }, "after": { "exists": true, "value": [[2, "note-a"]] }, "beforeVersion": 1 }
```

A creation has an empty `before` and a deletion an empty `after`. To get the stack before an effect, take the `after` places out of the stack it left and put the `before` places in.

Boards saved before `order-change` hold `order` effects, with the whole stack in `before` and again in `after`. Opening one rewrites them in memory as `order-change`, walking back from the current `order`; the file changes with its next save. That save can come with the opening itself: when the host gives participants from before icons their icon, or makes the Host's old browser identity part of the Host. Entry identities, authors, times, revisions and all other effects stay as they were, and the whole lists can be rebuilt from the result. Where an `order` effect does not lead to the stack after it, as in a file edited by hand, it and everything older stay as saved and can still be undone. An order never names an object twice; an old effect that does also stays as saved. FRAMES versions from before `order-change` refuse a version 2 board ("Unsupported board format or version. Use a compatible FRAMES version.") and leave the file alone; a browser tab still running such a version must be reloaded after the host is upgraded.

New agent entries also record the read revision, `basedOn`. When a stale proposal is blocked, the entry records unresolved `conflicts` with the target ID and field, the revision that blocked the proposal, and the retained and proposed values. A removed target has a null retained value and `reason: "removed"`. When a proposal references a removed object, the conflict records the proposal’s own target and its retained value. A fully conflicted request has an empty `effects` array. Older history entries can omit these fields.

A collaborator decides each unresolved conflict once, from the agent task. The request carries `resolve`: `{ taskId, revision, id, field, choice, against }`. `revision` names the agent entry, `choice` is `keep` or `apply`, and `against` is the field revision the collaborator compared. The authority rejects the decision with 409 when the field changed after `against`, so the collaborator compares again. `keep` carries no commands. `apply` carries exactly one `set` or `set-connection` with the proposed value, so the change is attributed to the collaborator. The entry records the decision as `resolution`. A conflict marked `requiresBatch: true` was held back with related commands, so applying one field in isolation is unavailable. Removed targets, removals and layer order can only be kept.

An applied agent edit to the `text` field of a human-created or human-edited object marks its history effect with `reviewText: true`. The effect holds the before and after text. The same `resolve` request accepts `keep` or `restore` for this review. Use the agent entry ID as `taskId` when the write has no task ID. A restore carries one `set` with the effect's previous text and succeeds only while the object's incarnation and text revision match the agent edit.

Human undo and redo submit a `revert` revision with the current `expectedRevision` and an empty command list. The authority reverses a participant's own compatible history entry and records the result as a new attributed entry with `reverts` naming the reversed revision. Later entries must be paired reversals by that participant; a concurrent board change rejects the request rather than replacing newer work. Restored objects and connectors retain their identity and receive fresh field revisions; immutable assets stay registered. The browser keeps its undo and redo stacks for the current session. Discussion, message, folder and participant changes are not reversible through these controls.

Batch atomicity keeps each human save together. The proof's selective conflict and undo behavior remains the basis for later agent-specific operations.

## Browser collaboration

The host issues one HTTP-only participant cookie, `frames_browser`, to each browser profile on page load and uses it on every board. A board-specific `frames_<hash>` cookie from earlier versions takes precedence, so a browser keeps the participant it already had on that board. A browser that blocks cookies is refused, and its page reads "Enable cookies to open this board."

The Host is whoever opens the local address, with or without a cookie, after a restart and in a second local browser: all of them act as the participant `ownerId`. `GET /api/me` returns the participant ID the browser saves as, and `host: true` for the local address. When the host first opens a board that holds a participant created by the host's own browser, that participant merges into the Host unless a debate uses their earlier identity as an asker or voter. Share-link guests reach the host through the Funnel proxy, which always adds forwarding headers. Any request with `X-Forwarded-For` or `Forwarded` is treated as a Share-link request everywhere, even when it rewrites `Host` to the local address: it is never the host, cannot reach the agent tools, and is refused when the board is not shared.

A guest has no participant until they join. Joining is one save that adds the guest with the chosen `name` and `icon`, and the browser keeps the join menu open until the host accepts it. Until then the only writes accepted are that join and an image upload for the icon. A returning browser with its cookie is already a participant and skips the join. Clearing the cookie leaves the old participant and its attribution in the document, and the browser joins again as a new one with a free name.

Names are local attribution labels, 1 to 40 characters, with no `@` or control characters and no surrounding spaces. A name is taken when another participant holds it under Unicode NFC normalization and in any letter case. A participant changes only their own name with `rename`. The `participant` history effect keeps the old name, so a message's `@Name` text still resolves to the person it mentioned, shown with their current name. The cookie survives localhost port changes. Cookie-free local command callers use the existing Host attribution. Agents are participants of kind `agent`, named by the agent itself through [the agent endpoint](agent-tools.md). A name already taken gets the suffix ` (agent)`, then ` (agent 2)` and so on.

Each participant, human or agent, may hold an `icon`: an ID such as `stamps/star` from the packs in `src/domain/participant-icons.ts` (Stamps: `star`, `bolt`, `spiral`, `comet`, `moon`, `mushroom`, `mountains`, `clover`, `wave`, `domino`; Faces: `wink`, `tongue`, `surprise`, `shy`). Pack icons are exclusive; uploaded images are not, so two people may upload the same image (CR-14). A participant who joins without choosing an icon, the Host included, receives the first free icon in that order. Once all are taken, newcomers have no icon and show their initial. A freed icon is not assigned to them automatically; they receive one only when the host reopens the board. A participant changes only their own icon with `icon`. With `ifFree: true`, as the browser sends it, a pack icon someone else holds is skipped instead of rejected: the rest of the batch saves and the participant keeps the icon they hold, which for a newcomer is the one given on joining. A batch that held nothing else is still recorded, with no effects, as its receipt. A custom icon is `asset/<sha256>` and references a registered PNG, JPEG, or WebP file up to 2 MB.
Register a new image with an `asset` command in the same change as the `icon` command. The board retains the original
bytes and displays a centered circular crop. The `participant` history effect records the change with `field: "icon"` and the old and new IDs. Boards saved before icons existed are still version 1: when the host opens one, each participant without an icon receives a free one, in participant order, and the board is saved once. An icon this version does not know, such as one from a newer pack, is kept and shows the initial. If the host cannot save the board when opening, it reports that it could not save.

Browsers read committed snapshots from `GET /api/board`. A request with the current board ID and revision can receive HTTP 204, so idle clients can check connectivity without downloading the document again. An open board also sends the mark of its last history entry, `<revision> <timestamp> <id>`, as the `history` parameter, and its saves send it URI-encoded in `X-Frames-History`. When the host's history holds that entry, the answer's `history` has only the entries after it and `historyAfter` says how many were left out; the browser joins them to the ones it holds. Any other mark, such as one from before the board was restored, gets the whole board, as do callers that send none. `historyAfter` is never saved. Browser saves identify their board in the `X-Frames-Board` header so a reused local port cannot redirect a pending save to another project.

## Persistence and host state

The service serializes saves, writes the complete candidate (history entries as the bytes made when each was added, since they never change) to a unique temporary file in `.frames`, flushes that file, then renames it over `board.json` on the same volume. On Windows it retries the rename for up to three seconds while another program, such as an antivirus scan, briefly holds `board.json` open. `.frames/.gitignore` excludes temporary files a crash leaves behind. It publishes the new in-memory state and returns success only after replacement succeeds. Failed writes retain the prior committed file and server state. Assets, run records, agent settings, shared card state, message marks and recovery records are written the same way, so after a stop at any point each file holds its last whole version, or is absent. A write cut short leaves only its temporary file, which the host removes when it next starts, once it owns the project. An asset is written under its content hash before any save refers to it, and an existing asset file is trusted only when its bytes still hash to its name.

`/clear` in a discussion hides its messages from the collaborator who confirms it, and from no one else. The IDs live in `.frames/cleared-messages/<hash>.json`, where `<hash>` covers the board and participant. `board.json`, history, undo and what agents read are unchanged. A request with an undecided agent change stays visible, and opening a cleared request from the board shows it again.

The notification bell lists the messages others wrote that mention the participant, from the committed discussions; cleared messages are left out. Opening one from the bell marks it read for that participant only. Those IDs live in `.frames/read-mentions/<hash>.json` with the same hash, served by `GET` and `POST /api/read-mentions`, and like cleared messages they never change `board.json`.

`.frames/members.json` records when each guest was last connected and whom the Host removed from the member list ([ADR 0010](adr/0010-host-moderates-the-board.md)): `{ "boardId", "lastSeen": { "<participant>": "<time>" }, "removed": ["<participant>"] }`. It is host state, git-ignored, never part of `board.json`, undo or a `.frames` archive. A guest is online while their board has polled `GET /api/board` in the last 15 seconds; the time is written at most once a minute and when the host stops. `GET /api/members` (host only) returns who is online and who is past; `POST /api/members/remove` (host only) takes `{ "ids" }` and keeps whoever is online when it runs. The board response names the removed participants in `X-Frames-Past`, so every browser leaves them out of its @ suggestions; their participant, name, icon and work stay in `board.json`, and the next poll from their browser puts them back.

`.frames/agents.json` holds the host's [agent choice](agent-tools.md#choosing-agents): which agents collaborators can mention, under what names, with which models, with which connectors for themselves and for guests, and whether guests' requests may use the web. It is host state, never part of `board.json`, and `.frames/.gitignore` excludes it so a cloned project starts with every agent off. It also excludes `renders/`, the scratch folder for charts and diagrams agents render.

### Debates

A debate (`@Claude Code debate @Codex <question>`) leaves ordinary objects on the board: one section, notes, stickers, text boxes, an SVG chart image and a table shape, each written by the agent that argued (the title of an argument, a plan or a table is a bold text box set over it, because a note has one text style), through the same commands as any agent write. They carry no marker and old boards load as before; delete or move any of them and the debate carries on around it (a title follows its note when that is moved and goes when it is deleted). What is not an object is kept in `.frames/debates/<hash>.json`, where `<hash>` covers the board and the debate: the question, the two agents, the tone, the turns started and finished, which post is which object, each participant's vote and the result. It is host state, git-ignored, and it is not board history, so undo does not touch it. An [archive](archive-format.md#version-3-debate-votes-and-results) also carries the debate record once voting is open or the debate is closed.

The host starts every turn and writes the turn into the record before it asks the agent, so a restart, a retry or a repeated request cannot add a turn: a joke has 4 turns and a serious debate 6, and `MAX_AGENT_HOPS` is not involved. A turn that was running when the host stopped is not run again; the vote opens with what is posted. `GET /api/debates` returns the records for the board page. `POST /api/debates/<id>/vote|end|stop` need a participant who joined; ending and stopping are refused for anyone but the person who asked.

### Restart recovery

After a stop the host reopens the last confirmed `board.json`; its history is the account people read, and nothing recovery does rewrites it. Three kinds of record stay apart:

- **Board history** (`board.json`): what changed, by whom, for which agent task, with the saved answer of every finished task.
- **Recovery records** (`.frames/recovery/`, host state, git-ignored): `tasks/<request>.json` holds the agent, discussion, status and a fingerprint for each request awaiting an answer. The host records it as `queued` before saving the message and as `active` before opening the agent. If it cannot record the start, the agent does not run and the host reports the failure. The host removes the record once the answer is saved. An `interrupted` or `failed` record without an answer stays for later restarts to report. `sessions.json` maps each agent to the native session its product keeps for the board: Claude Code's session ID, Codex's thread ID.
- **Native transcripts**: what Claude Code and Codex keep of each session. FRAMES never reads, copies or writes them; it only resumes them (`--resume`, `thread/resume`) when the session still exists. A session the product no longer has fails that one request with `session_unavailable`, and the next request starts a new one.

When the host starts it settles each task record against the board. The host removes the record if the answer is on the board. It also removes a `queued` record if the message is gone or a debate record already accounts for the request. It reports `restart_before_start` for a queued request and `restart_interrupted` for an active one, including how many board changes were saved. It cannot account for effects in the project folder. An interrupted task requires a new request from the person who wants it to run again. The restarted host rejects calls still using the previous host's secret.

`.frames/server.lock` contains the current host PID, instance identity and local URL. It is ephemeral host state, not board content. The running host also holds an operating-system lock on `.frames/server.guard` for its lifetime. Another launch verifies the running instance and opens it. When no host holds the guard, the lock is reclaimed; a lock written by an older launcher without the guard is reclaimed once its PID has ended. A lock left unreadable for more than two seconds, such as one cut short by a crash, is also reclaimed. The host chooses an available local port by default, keeping different projects independent.

`GET /api/board` reads the committed document. `GET /api/host` identifies the local host for repeated startup. `GET /api/agent-settings` lists the agents the host can enable, with each one's state, name, model and model list; `PUT` saves the host's choice and returns the same view, or 400 with the reason it refuses. `GET /api/agent-settings/check?agent=<id>` answers `{}` or `{ problem }`: whether an agent that is on can work; for Codex on Windows it runs `codex sandbox -- cmd /c exit 0` once per executable, with a 20 second limit. It answers only the host and refuses every method from a guest with 403. A change must also carry the local address as `Origin` and the board ID in `X-Frames-Board`, so other pages open in the host's browser cannot send one. Static serving is limited to the built client; the project folder is not a general file server.

Unknown format versions and malformed documents stop startup. The parser validates object geometry, identities, actor references, ordering, container nesting, connector bindings, asset references, tombstones and structured history shape. It does not authenticate edited files or claim that history is a signed audit log. JSON extension values use JavaScript's JSON number/value model. `.frames/agent-secret` holds the secret agent calls must carry. Each new host replaces the secret under the project lock and makes it readable only by the PC's user. The host also adds the secret and its lock files to `.frames/.gitignore`.

Image crops use optional `content.crop`: `{ x, y, width, height }` as fractions of the original asset. Coordinates are nonnegative, sizes positive, and the rectangle stays inside `[0, 1]`. Missing or null means the full image. The `crop` field has its own revision; geometry and crop are saved atomically as one undoable edit. Cropping never changes the asset bytes or asset ID.
