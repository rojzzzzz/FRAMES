---
name: images
description: Use when adding a picture, chart or diagram to the board or a document.
---

# Images

Never send image bytes or base64 in text. A picture is a file or inline SVG, never pasted bytes. A flowchart of connected shapes on the board is not a picture: follow the `diagrams` guide.

## Diagrams and charts

You draw these yourself, as code. Start with the way that needs nothing installed:

1. **Inline SVG in an HTML document.** Write `<svg viewBox="0 0 400 240">…</svg>` with `rect`, `line`, `path`, `circle` and `text` straight into the page with `edit_document`. A bar chart is one `rect` and one `text` per bar, plus axis lines. No script, `image`, `use` or link inside it. Nothing touches the project folder.
2. **A new card.** `attach_asset` with `name` such as `chart.svg` and the SVG as `text`: no file is written.
3. **A PNG,** when a tool for it already exists on the host: matplotlib or plotly for charts, `mmdc` for Mermaid. Save it under `.frames/renders/`, never the project folder, then attach it as below. Never install anything, and do not stop when a tool is missing: use the SVG above.

Photos and illustrations are not code: ask the person to mention @Codex.

## Attaching a file

1. New image card: `attach_asset` with the image `path` and no `objectId`.
2. Picture in a Markdown document or an HTML document: `attach_asset` with the PNG, JPEG, GIF or WebP `path`, the document's `objectId` and `as`, the name the document will use, such as `hero.png`. Use the revision it returns as `basedOn` for the next call. The document's source is unchanged. A Markdown document also takes an SVG.
3. Write the reference with `edit_document`: `<img src="hero.png" alt="Hero image">` in HTML, `![Hero image](hero.png)` in Markdown. Pick an exact, unique place using `search_document` or `read_document`.

Paths are accepted inside the project folder (outside `.frames`), in `.frames/renders/` for PNG, JPEG, GIF, WebP and SVG, and, for PNG, JPEG, GIF and WebP, inside Codex's generated images folder. Files are limited to 25 MB.
