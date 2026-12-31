---
name: images
description: Use when adding a picture or chart, or a diagram inside a document.
---

# Images

Never send image bytes or base64 in text. A picture is a file or inline SVG, never pasted bytes. A flowchart of connected shapes on the board is not a picture: follow the `diagrams` guide.

## Diagrams and charts

You draw these yourself, as code. Start with the way that needs nothing installed:

1. **Inline SVG in an HTML document.** Write `<svg viewBox="0 0 400 240">…</svg>` with `rect`, `line`, `path`, `circle` and `text` straight into the page with `edit_document`. A bar chart is one `rect` and one `text` per bar, plus axis lines. No script, `image`, `use` or link inside it. Nothing touches the project folder.
2. **A new card.** `attach_asset` with `name` such as `chart.svg` and the SVG as `text`: no file is written.
3. **A PNG,** when a tool for it already exists on the host: matplotlib or plotly for charts, `mmdc` for Mermaid. Save it under `.frames/renders/`, never the project folder, then attach it as below. Never install anything, and do not stop when a tool is missing: use the SVG above.

## Photos and illustrations

If your mention prompt says you can generate images, make the photo or illustration yourself. Otherwise, use the exact @Name from the prompt for an agent marked as able to generate images. Put that mention in your reply with what to make and where it belongs. Say you handed it off only if you mentioned the agent.

If no image generator is listed, tell the person you could not make the photo or illustration. Agents hand work on at most twice after a person's request. When `request.handoffs` is 2, do what you can and tell the person which agent to ask and what to request.

## Annotating a photo

Open `view_object` first. Use its coordinate mapping to place `add_objects` arrows, transparent circles and text labels over the feature; leave the original image untouched. Pick a bright colour that contrasts with those actual pixels, not with the canvas theme. Photos stay the same in light and dark mode, and objects over them keep their saved colours.

For a label over a busy photo, use an opaque backdrop: for example `fill: "#ffffff"`, `color: "#14243c"`, `textSize: 18`, `textStyle: "bold"` on a text object. Give the words room instead of squeezing a caption into a tiny box. Agent-created text boxes grow vertically when needed; width only grows if a glyph cannot fit. Requested dimensions are minima: read the saved dimensions with `read_objects` before placing the next label. Keep labels clear of the feature and each other. Check the colour against both bright and dark parts of the photo; a bright colour alone is not readable everywhere.

## Attaching a file

1. New image card: `attach_asset` with the image `path` and no `objectId`.
2. Picture in a Markdown document or an HTML document: `attach_asset` with the PNG, JPEG, GIF or WebP `path`, the document's `objectId` and `as`, the name the document will use, such as `hero.png`. Use the revision it returns as `basedOn` for the next call. The document's source is unchanged. A Markdown document also takes an SVG.
3. Write the reference with `edit_document`: `<img src="hero.png" alt="Hero image">` in HTML, `![Hero image](hero.png)` in Markdown. Pick an exact, unique place using `search_document` or `read_document`.

Paths are accepted inside the project folder (outside `.frames`), in `.frames/renders/` for PNG, JPEG, GIF, WebP and SVG, and, for PNG, JPEG, GIF and WebP, inside Codex's generated images folder. Files are limited to 25 MB.
