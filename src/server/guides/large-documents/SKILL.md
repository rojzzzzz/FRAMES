---
name: large-documents
description: Use when a document is too large to read whole, or you need to find or change part of one.
---

# Large documents

Never load a document whole to change a part of it. Find the spot, read a few lines, replace exact text.

1. Know where to look. If you can name a word, class or heading, go to 2. Otherwise `read_document` with `id` and `outline: true` (alone) returns headings, ids, landmarks, scripts and styles, each with `line` and `endLine`.
2. `search_document` with `id` and `query` returns `count` and each match's `line` and a short `text`. Search `.logo {`, not `logo`: a precise query gives one hit. Add `regex: true` or `caseSensitive: true` only when needed.
3. `read_document` with `id`, `startLine` and `endLine`, a few lines around the match. Never the whole file. Skip this when the match `text` already shows the whole `old`.
4. `edit_document` with `id`, `basedOn` and `edits`: `{ old, new }` pairs. Copy `old` exactly from step 3 and keep it small: the one line plus a few characters of its neighbour if the line alone repeats. Never a whole block.
5. The result returns a new `revision`. Use it as `basedOn` for the next edit; no re-read needed.

Several pairs in one call apply in order and are all-or-nothing, so use one call for changes that belong together.

## Example: "more space under the logo"

1. `search_document` `.logo {` returns 1 match at line 7: `.logo { height: 40px; }`.
2. `read_document` lines 5 to 9 confirms it is the style rule.
3. `edit_document` with `old: ".logo { height: 40px; }"` and `new: ".logo { height: 40px; margin-bottom: 24px; }"`. Under 1% of a 280,000-character app was read.

## When it fails

| Answer | Do |
| --- | --- |
| `edit_failed`, `found: 0` | `old` is not in the source. Search it again and copy it exactly: spaces, quotes and line breaks included. |
| `edit_failed`, `found: N` | `old` is not unique. Read the first of `details.lines`, then add the text around it. Nothing changed, not even pairs before it. |
| `stale` (409) | The document changed after your `basedOn`. Search again, then retry with the current revision from `board_info`. |
| `search_timeout` | A regex took over 2 seconds. Search plain text, or a simpler pattern. |
| `invalid_arguments` with `totalChars` and `totalLines` | A line or offset is past the end. Use a range inside those totals. |

## Rules

- Change board documents only with these tools. Never edit the project file, and never use `attach_asset` to resend a whole document for a small change.
- HTML apps show the change at once. Markdown and HTML are edited the same way.
- To add a picture, follow the `images` guide: attach it first, then write the reference with `edit_document`.
