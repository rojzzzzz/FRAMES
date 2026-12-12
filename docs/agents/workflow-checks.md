# Workflow checks

`npm ci` runs `prepare`, setting `core.hooksPath` to `.githooks` in this repository, including linked worktrees. The pre-commit hook rejects `main` commits and runs `kanvas.py check` on the index's `kanvas.json` only when that file is staged. Errors block commits; warnings do not. Node and Python must be on PATH.

`kanvas.py finish` and the PR wording check share `check-summary`. They reject the whole word “verified” (case insensitive) unless it is part of “not verified”, or its sentence/line starts with `tested:` or `live:`. Markdown emphasis, bullet prefixes and numbered lists are allowed. A period, question mark, exclamation mark or newline ends that label's scope. This catches unqualified wording; it cannot establish whether a claim is true or whether every claim has been labelled.

`npm test` checks that tests spell out expected copy: named imports ending in `_MESSAGE` or `_MESSAGES` from `src/` fail, including aliases. Member reads and destructuring of these names also fail, covering namespace and dynamic imports. Keep exported user-facing message constants in this naming convention; numeric limits such as `MAX_MESSAGE_LENGTH` are allowed.

The daily “Close accepted Kanvas issues” workflow reads the committed board on the default branch. It closes only issues named by a done task's `GitHub issue: #123` or `GitHub issue: [#123](https://github.com/owner/repo/issues/123)` line (a plain URL also works). Other links, other repositories and pull requests are ignored. It removes `needs-info`, preserves other labels, and makes no further writes on reruns. Manual dispatch defaults to dry run. Locally run `node scripts/close-done-issues.mjs` with `GITHUB_REPOSITORY` and `GITHUB_TOKEN` to preview; `--apply` enables writes. The workflow uses only the default token with `contents: read` and `issues: write`.

The board remains tracked pending the human's decision about its authoritative location. The daily job sees committed task states, so an uncommitted acceptance is picked up only after the board is committed.
