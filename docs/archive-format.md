# FRAMES archive, version 1

A `.frames` archive moves one complete board between project folders: a snapshot of the [working document](board-format.md) and its files in one ZIP package. It is not a second live document and nothing keeps it in sync with the board it came from.

## Use

- **Export:** Preferences, **Export board**, from the host's browser; or `frames export [project-folder] [--out file.frames]`, which reads the saved files and works whether or not a host is running. The file is named after the board (`<title>.frames`) and an existing file is never replaced.
- **Import:** `frames import <archive> [project-folder]` creates the board in a project folder that holds none, then `frames` opens it. Importing never merges into or replaces a board.

Add `*.frames -text` to the project's `.gitattributes` before committing archives (see [board-format](board-format.md#tracking-assets-in-git)).

## Layout

```text
manifest.json
board.json
assets/<sha256>.<ext>
```

| File | Content |
| --- | --- |
| `manifest.json` | `format: "frames-archive"`, `version: 1`, `boardId`, `title`, `revision`, `exportedAt` (UTC). |
| `board.json` | The working document of [board-format](board-format.md), with its own `format: "frames-board"` and `version`. Not rewritten for the archive: every object, connector, discussion, participant, tombstone, history entry and `extensions` value, and every field this version does not know, is carried as it is. |
| `assets/<sha256>.<ext>` | The original bytes of each file in the board's `assets`, at the package-relative `path` its record names. |

There are two versions: `version` in the manifest is the container (this document); `version` in `board.json` is the board schema. Both are checked on import. Object and asset identities are not renumbered, so a board keeps its IDs wherever it is imported. Asset references are package-relative; the archive holds no absolute path, and no host name or address.

Import accepts exactly these files. A file of another name, or one no object uses, makes the whole archive refuse rather than be silently dropped. A change that adds files or changes what a field means raises the manifest `version`; a FRAMES that does not know the version refuses the archive and says which version it found.

The ZIP profile is plain: files stored or deflated, UTF-8 names, no folders, encryption, ZIP64 or multi-part packages. A package holds at most 4 GB; assets are at most 25 MB each.

## What is not exported

Machine and runtime state is not board data and is never exported:

- `.frames/agent-secret`, `.frames/agents.json` and anything about running or past agent sessions;
- `.frames/server.lock`, `server.guard`, the host log and `.frames/renders/`;
- each person's private marks: `cleared-messages/`, `read-mentions/`, and HTML card storage in `app-storage/` and `shared-state/` (follow-up: card data people shared is collaborative, but lives outside the working document today);
- the Share link and anything about sharing.

Import writes only `.frames/board.json` and `.frames/assets/`. The imported board starts with every agent off and no share link, like a clone. The Host of the new location acts as the board's `ownerId`, so the exporter's attribution is kept without needing their browser or account. Anyone who joined the original board keeps their name, icon, authored objects, messages and history entries as participants; their browsers hold no cookie for the new host and join it again as new participants.

## What import checks

Everything is checked before the first byte is written, so a refused archive leaves the project folder as it was:

- the ZIP is complete and its file list is intact; files do not overlap and none runs past the end;
- the manifest says `frames-archive`, names a version this FRAMES supports and describes the board in `board.json` (same ID and revision);
- `board.json` opens with the same checks as the working document: format and version, identities, ordering, containers, connectors, asset records, history;
- every registered asset is present, and its size and SHA-256 match its record; no other file is present;
- no name is absolute, contains `..`, a drive, a backslash or a control character; a link, an encrypted file or an unknown compression is refused;
- nothing unpacks to more than it declares (checksums are verified too), a file is at most its limit (25 MB per asset, 256 MB for `board.json`), the package holds at most 20,000 assets and 8 GB unpacked;
- the project has no board, and no file `.frames/assets/` already holds under an asset's name holds different bytes.

The assets are written first and `board.json` last, each through a temporary file, so a failure in between leaves no board that FRAMES could open.

## Revision retention and asset cleanup

- **History is exported whole.** FRAMES keeps every history entry of a board, and an archive carries all of them with their effects, task IDs, agent receipts and conflict decisions. There is no pruning or compaction, so Undo, Redo and task attribution work after import as before. A future retention policy that drops history must say so here and raise the archive version.
- **Assets are never removed.** A registered asset stays in the board after the object that used it changes or goes: the history entry of a replaced Markdown file names the old file. Export includes every registered asset, referenced or not, and import restores all of them.
- **Files that were never registered are not part of the board.** A file uploaded and never saved to the board, such as an upload cancelled before saving, lies in `.frames/assets/` but is not in `board.json`. Export leaves it out, and it may be deleted by hand at any time. Export refuses, naming the file, when a registered file is missing or changed, instead of exporting an incomplete board.
