---
name: diagrams
description: Use when drawing a flowchart or a diagram of connected shapes on the board.
---

# Diagrams

A board diagram is shapes and connectors that people can move and edit.

## Pick the tool

- `create_diagram`: new connected nodes, laid out by the host. Flowcharts, process maps, trees.
- `add_objects`: objects you position yourself (`x` and `y` required), or one more box and connector for a diagram already there. Its `connectors` take the fields of `edges` below.
- `update_objects`: change or remove what exists.

Every write sends `basedOn`, the revision you last read, and your `taskId`. On `stale`, read again and retry with the new revision.

## Find free space

1. `board_outline` lists ids, types and titles, with no positions.
2. `read_objects` on the top-level ids gives each `geometry`. Inside a section or group, x and y are relative to its `parent`.
3. Without `at`, the top-left corner goes 80 units right of the rightmost object, at y 40: nothing overlaps. To place it elsewhere, pass `at: { x, y }` and keep 80 units clear of every box you read, sections included.

A default node is 240 × 180 (circle and rounded 180 × 180); layers sit 72 apart, nodes in a layer 48 apart. Five layers with two nodes in the widest is 1,488 × 408. `width` (64–8192) and `height` (48–8192) resize a node.

## Build

- `nodes`: each has a `ref` you choose, unique in the call. `text` is the label. `type` defaults to `shape`: rectangle, circle, pill, diamond, rounded, hexagon, parallelogram, cylinder, horizontal-cylinder, document, cloud, person, table. Only a shape takes `shape`, else `invalid_arguments`. Other types: note, text, sticker, section, group.
- `edges`: `from` and `to` are refs or ids on the board. `label` up to 1,000 characters. `arrow` is `none`, `end` (default) or `both`. `fromSide` and `toSide` are top, right, bottom or left; by default they face each other. Edges take no stroke.
- `direction`: `right` (default) or `down`. A node sits one layer after its latest source; a return edge in a cycle is drawn but moves nothing. Nodes in a layer keep the order of `nodes`: list the main path first. An explicit `x` and `y` skips the layout and is relative to `at`.
- `section`: a title. It adds a section around the nodes with 32 units of padding (at least 640 × 420) and they become its children; a `parent` there must be another node ref.

The result's `created` maps each ref to its new ID, with `connectors` and `section` IDs.

Pill for start and end, rectangle for a step, diamond for a decision with a `label` such as Yes or No on each edge out of it.

## Style

Defaults are the FRAMES palette: shapes lilac #ebe4ff with a #70776e outline, notes mint #d9f8e5, text ink #16171a, connectors #70776e with an arrow at the end. Amber #fff0c4 marks one thing. Keep ink on pale fills. A paint is `#rrggbb` or `transparent`; a connector `stroke` is `#rrggbb`. `style` also sets textSize (8–96), textAlign and strokePattern. Labels are a few words, with no captions or helper text.

## Edit

`update_objects` takes `objects` (`id`, then `text`, `x`, `y`, `width`, `height`, `shape` or `style`, which merges; the type stays), `connectors` (`id`, then `label`, `arrow`, `stroke`, `from`, `to`, `fromSide`, `toSide`) and `remove`, whose objects take their connectors along. Connector IDs are in `board_outline` and the create result. To insert a step, `add_objects` for it and its connectors, then repoint the old connector's `from` or `to`.

## Check

Before saying it is done, `view_object` on any node or on its section: it returns the whole diagram as the canvas draws it, as a picture. Look at it and fix what a person would notice: cramped or overlapping boxes, crossing connectors, clipped labels, clashing colours or ink hard to read on its fill. Fix with `update_objects`, then look again. Then `read_objects` on the created IDs: every connector's ends are the intended nodes; every edge out of a decision has a label.
