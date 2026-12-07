---
name: large-documents
description: Use when a board document or HTML app is too large to read whole, or you need to change part of one.
---

# Large documents

`read_objects` cuts a document's source at 100,000 characters and sets `truncated: true`. Never try to load the whole file. Work from the map to the part, then edit it.

1. Map it: `read_document` with `id` and `outline: true` (alone, no range fields) returns headings, ids, landmarks, and scripts and styles, each with `line` and `endLine`. For a 340,000-character HTML app that is about 5 KB. If `truncated: true`, entries are missing: use `search_document` for the rest.
2. Find the exact line: `search_document` with `id` and a `query` returns the match count and each match's line, column, offset and a short excerpt. Add `regex` or `caseSensitive` when you need them.
3. Read only that part: `read_document` with `id` and `startLine` and `endLine` (an outline range works), or `offset` and `length`. It returns `totalChars` and `totalLines`; follow `nextOffset` to continue.
4. Change it: `edit_document` with `id`, `basedOn` and exact `old` and `new` text pairs. Each old text must occur exactly once, so copy it from what you just read, with enough surrounding text to be unique. Pairs apply in order and all-or-nothing.
5. Chain edits with the revision `edit_document` returns as the next `basedOn`.

Change board documents with these tools, not by editing project files. To replace a document wholesale, use `attach_asset` with `objectId`.
