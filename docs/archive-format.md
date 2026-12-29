# FRAMES archive, versions 1 to 3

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
shared-state/<sha256>.json
debates/<hash>.json
```

| File | Content |
| --- | --- |
| `manifest.json` | `format: "frames-archive"`, `version` (1, 2 or 3), `boardId`, `title`, `revision`, `exportedAt` (UTC), `sharedState` in versions 2 and 3, and `debates` in version 3. |
| `board.json` | The working document of [board-format](board-format.md), with its own `format: "frames-board"` and `version`. Not rewritten for the archive: every object, connector, discussion, participant, tombstone, history entry and `extensions` value, and every field this version does not know, is carried as it is. |
| `assets/<sha256>.<ext>` | The original bytes of each file in the board's `assets`, at the package-relative `path` its record names. |
| `shared-state/<sha256>.json` | Versions 2 and 3 carry the [shared data of an HTML card](board-format.md#html-apps) byte for byte from `.frames/shared-state/`. The name hashes the board ID, object ID and incarnation. |
| `debates/<hash>.json` | Version 3 carries the saved records of [debates](board-format.md#debates) with voting open or closed, byte for byte from `.frames/debates/`. The name uses the first 32 lowercase hex characters of SHA-256 of the board ID, a newline, and the debate ID. |

The manifest versions the container. The board schema has its own `version` in `board.json`. Import checks both and keeps object, participant and asset IDs. Asset paths are relative to the package.

Import accepts exactly these files. A file of another name, or one no object uses, makes the whole archive refuse rather than be silently dropped. A change that adds files or changes what a field means raises the manifest `version`; a FRAMES that does not know the version refuses the archive and says which version it found.

### Version 2: shared data of HTML cards

Shared data is an addition, not a change of meaning, and an archive says version 2 only when it holds some. A board with no shared data is exported as version 1, exactly as before, so every FRAMES that imported it still does. A board whose cards hold shared data is exported as version 2, and a FRAMES that only knows version 1 refuses it at the manifest with "This archive uses format version 2, which this FRAMES cannot import. Update FRAMES, then import it again." Importing it without the shared data would silently drop what people shared, which this format never does. A FRAMES that knows version 2 imports both.

Versions 2 and 3 list every shared-data file in `sharedState`, so a file lost from the package is reported as missing instead of the board arriving with empty cards.

- **Which data.** Only the shared store of each card that is on the board: the one `shared` of the app, with its keys and each participant's own value. A card's data lives in `.frames/shared-state/` and is deleted when its card is removed, so data of a removed card is not exported, nor is a file left behind in that folder for a card that is not on the board. An undone removal brings the card back with an empty store, and so does an archive that has none for it.
- **Not exported.** The per-person storage of a card (`.frames/app-storage/`) is each browser's private state and stays out, as it did in version 1.
- **Unknown data is kept.** Import checks the fields it knows (`objectId`, `incarnation`, `revision`, `keys` and `owned` as lists of name and value) and writes the file as it came, so fields a newer FRAMES added are not lost. Values inside `keys` and `owned` are not looked into.
- **Limits.** A file is at most 256 KiB, where a card keeps at most 64 KiB of JSON. Shared-data files count toward the package's file limit.

### Version 3: debate votes and results

Export uses version 3 when it includes a debate record. The manifest lists the record paths in `debates` and includes `sharedState`, which is empty when the board has no shared card data. Versions 1 and 2 still import with the debate objects they originally included.

- The archive carries debates with voting open and closed debates, including ties and stopped debates. Each record keeps its question, sides, post references, votes and any result. Agent turns still in progress stay with the original host. Import never starts a turn.
- Ballots keep the IDs of the participants who cast them. The imported board already includes their names and icons. A person who joins with a new browser identity receives a new participant ID and cannot claim an earlier ballot by matching a name. The imported host acts as the saved board owner. An open vote can still be ended only by the participant who asked for the debate.
- A record is at most 256 KiB. Debate records share the package file limit with assets and shared card data. Import keeps the records under the git-ignored `.frames/debates/` directory.

The ZIP profile: files stored or deflated, UTF-8 names, no folders, encryption or multi-part packages. A package is plain ZIP while it fits, and [ZIP64](#zip64-and-size-limits) beyond that.

## What is not exported

Machine and runtime state is not board data and is never exported:

- `.frames/agent-secret`, `.frames/agents.json` and anything about running or past agent sessions;
- `.frames/recovery/` and `.frames/codex-threads/`, which only mean something on the PC whose agents they name;
- `.frames/server.lock`, `server.guard`, the host log and `.frames/renders/`;
- `.frames/members.json`: when each guest was last here and whom the Host removed from the member list ([ADR 0010](adr/0010-host-moderates-the-board.md)). They stay participants of the board, so an imported board lists them again;
- current agent turns of debates still taking turns. Their saved section, posts and pictures are ordinary objects and travel with the board;
- each person's private marks: `cleared-messages/`, `read-mentions/`, and the per-person HTML card storage in `app-storage/`; the data cards share is exported, see [version 2](#version-2-shared-data-of-html-cards);
- the Share link and anything about sharing.

Import writes `.frames/board.json`, `.frames/assets/`, any `.frames/shared-state/` and `.frames/debates/`, and adds the debate ignore rule when needed. It holds the project's host lock while it writes, so FRAMES cannot start there and create a board of its own meanwhile. The empty lock file `.frames/server.guard` stays, as after any start. The imported board starts with every agent off and no share link. The Host acts as the board's `ownerId`. Other participants keep their names, icons, authored objects, messages and history entries.

## What import checks

Everything is checked before the first byte is written, so a refused archive leaves the project folder as it was:

- the ZIP is complete and its file list is intact (for ZIP64, the end record, its locator and every 64-bit field are checked, see below); files do not overlap and none runs past the end;
- the manifest says `frames-archive`, names a version this FRAMES supports and describes the board in `board.json` (same ID and revision);
- `board.json` opens with the same checks as the working document: format and version, identities, ordering, containers, connectors, asset records, history;
- every registered asset is present, and its size and SHA-256 match its record; no other file is present;
- every file the manifest lists under `sharedState` is present and holds shared data FRAMES can read, for a card that is on the board, under the name that card's data has; no other shared-data file is present;
- every file listed under `debates` has a name that matches the board and debate IDs, a readable record, and votes that agree with any final tally and winner;
- no name is absolute, contains `..`, a drive, a backslash or a control character; a link, an encrypted file or an unknown compression is refused;
- nothing unpacks to more than it declares and each checksum matches. The unpacked size and file count follow the [limits](#zip64-and-size-limits);
- the project has no board or running FRAMES and no asset, shared-data or debate file already holds different bytes under an archive file's name.

Assets, shared data and debates are written first and `board.json` last, each through a temporary file, so a failure in between leaves no board that FRAMES could open.

## ZIP64 and size limits

A plain ZIP package cannot hold a size, an offset or a file list position of 4 GB (`0xFFFFFFFF`) or more, or 65,535 files. Export writes **plain ZIP whenever everything fits**, so small archives are the same as before. When a package needs more, export writes ZIP64 and only as much of it as it needs:

- a file of 4 GB or more, or one that starts at 4 GB or later, gets a ZIP64 extra field in its file list entry (and its sizes in its local header); the 32-bit fields it replaces hold `0xFFFFFFFF`, and the extra field holds exactly the 64-bit values for the fields that do, in the order uncompressed size, compressed size, offset;
- a file list of 4 GB or more, that starts at 4 GB or later, or that holds 65,535 files or more, gets a ZIP64 end record and its locator before the end record, and the end record's fields hold `0xFFFF` or `0xFFFFFFFF` for what moved.

Standard tools read these packages (Python's `zipfile` was checked against a ZIP64 package this FRAMES wrote, and FRAMES against one Python wrote). Import reads them under the same checks as plain ZIP, and refuses, naming the problem and leaving the folder untouched:

- a ZIP64 marker with no locator, a locator that does not point to a ZIP64 end record before it, a record of an impossible size, or a record and end record that disagree about the file count, file list size or position;
- a package split across disks;
- a ZIP64 extra field that is cut short, repeated, malformed, or holds more or fewer values than the 32-bit fields marked with `0xFFFFFFFF` call for, or a 64-bit value a JavaScript number cannot hold exactly;
- the limits below, applied to the 64-bit values exactly as to 32-bit ones: a huge declared file count, file list or size is refused before the file list is read or anything unpacked.

The limits stay as they were. They bound what an import writes to disk and keeps in memory, not what ZIP can describe:

| Limit | Value | Why |
| --- | --- | --- |
| Asset | 25 MB each | The same as for uploading a file to a board; every file is read whole into memory, one at a time, to be checked. Not changed by ZIP64. |
| `board.json` | 256 MB | The working document is read whole. |
| Shared-data or debate file | 256 KiB each | Bounds the size of each saved record. |
| `manifest.json` | 64 KiB | Bounds the lists of shared-data files and debate records. |
| Files | 20,000 assets, shared-data files and debate records | Bounds the file list read into memory (16 MB at most). |
| Together unpacked | 8 GB | A small package can declare, and deflate, far more than it weighs; this bounds the disk an import can fill. Export refuses a board over it, naming its size, instead of writing an archive FRAMES would then refuse to import. |

So a package of more than 4 GB, up to about 8 GB, is possible and imports; a board with more than 8 GB of files cannot be exported yet. Raising the 8 GB limit is a change of this table only, not of the format.

## Revision retention and asset cleanup

- **History is exported whole.** FRAMES keeps every history entry of a board, and an archive carries all of them with their effects, task IDs, agent receipts and conflict decisions. There is no pruning or compaction, so Undo, Redo and task attribution work after import as before. A future retention policy that drops history must say so here and raise the archive version.
- **Assets are never removed.** A registered asset stays in the board after the object that used it changes or goes: the history entry of a replaced Markdown file names the old file. Export includes every registered asset, referenced or not, and import restores all of them.
- **Files that were never registered are not part of the board.** A file uploaded and never saved to the board, such as an upload cancelled before saving, lies in `.frames/assets/` but is not in `board.json`. Export leaves it out, and it may be deleted by hand at any time. Export refuses, naming the file, when a registered file is missing or changed, instead of exporting an incomplete board.
