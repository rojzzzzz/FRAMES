---
name: images
description: Use when adding a picture to the board or a document.
---

# Images

Never send image bytes or base64 in text. An image is a file: save or generate it, then attach it by path.

1. Get the file. Only Codex can generate images, with its own image generation tool; it saves the file under its generated images folder and reports the path. Other agents use an image file that already exists in the project, and ask the person to mention @Codex when a new picture is needed.
2. New image card: `attach_asset` with the image `path` and no `objectId`.
3. Picture in a document: `attach_asset` with the image `path`, the document's `objectId` and `as`, the name the document will use, such as `hero.png`. Use the revision it returns as `basedOn` for the next call. The document's source is unchanged.
4. Write the reference with `edit_document`: `<img src="hero.png" alt="Hero image">` in HTML, `![Hero image](hero.png)` in Markdown. Pick an exact, unique place using `search_document` or `read_document`.

Paths are accepted inside the project folder (outside `.frames`) and, for PNG, JPEG, GIF and WebP, inside Codex's generated images folder. Files are limited to 25 MB; an HTML document shows PNG, JPEG, GIF and WebP, not SVG.
