# Issue tracker: GitHub

Repository: rojzzzzz/FRAMES.
Issues and specs live in GitHub Issues. Use the gh CLI.
Run commands from this checkout, or pass --repo rojzzzzz/FRAMES.

## Operations

- Create: gh issue create --title "..." --body-file <path>
- Read: gh issue view <number> --comments
- List: gh issue list --state open --json number,title,body,labels,comments
- Comment: gh issue comment <number> --body-file <path>
- Label: gh issue edit <number> --add-label "..." or --remove-label "..."
- Close: gh issue close <number> --comment "..."

Publishing to the tracker means creating a GitHub issue.
Fetching a ticket means reading its issue and comments.

## Pull requests

PRs as a request surface: no.

## Wayfinding

- Map: one issue labelled wayfinder:map.
- Children: GitHub sub-issues labelled wayfinder:<type>, where type is
  research, prototype, grilling, or task.
- If sub-issues are unavailable, use a task list in the map and
  "Part of #<map>" in each child.
- Blocking: use native GitHub issue dependencies. If unavailable,
  record "Blocked by: #<number>" in the child.
- Frontier: first open, unblocked, unassigned child in map order.
- Claim: assign the child to @me before starting.
- Resolve: comment with the answer, close the child, then append
  a summary and link to the map's Decisions-so-far.
