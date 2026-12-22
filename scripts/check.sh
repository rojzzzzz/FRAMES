#!/usr/bin/env bash
# Every check a pull request must pass; CI and the Stop hook (.claude/hooks/on-stop.mjs) both run this file.
# Runs all checks even after one fails, then lists the failures and exits 1.
set -u
cd "$(dirname "$0")/.."

failed=()
step() {
  local name=$1; shift
  echo "::group::$name"
  "$@" || failed+=("$name")
  echo "::endgroup::"
}

# CI starts without node_modules; locally, reinstall only when the lockfile changed since the last install.
if [ ! -f node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  step "npm ci" npm ci
fi

checkout_state() { { git status --porcelain; git diff; } | git hash-object --stdin; }
before=$(checkout_state)

# Layer rules in .dependency-cruiser.cjs: domain stays pure, client and server stay apart, no new runtime cycles.
step "check:deps" npm run check:deps
# Type-aware ESLint (tools/lint). Known old violations are counted in eslint-suppressions.json; a new one fails, and so does a fixed one left in the list (npm run lint -- --prune-suppressions).
step "lint" npm run lint
# knip: unused files, exports and dependencies.
step "check:dead" npm run check:dead
# Build, typecheck of src and tests, and Vitest, including the UTF-8 check in tests/encoding.test.ts.
step "npm test" npm test

# A build must leave tracked files as they were (generated files committed as built).
# CI starts from a clean checkout, so there nothing may differ from the commit at all.
if [ "$before" != "$(checkout_state)" ] || { [ -n "${CI:-}" ] && [ -n "$(git status --porcelain)" ]; }; then
  git status --porcelain
  failed+=("the checks changed files in the checkout")
fi

if [ ${#failed[@]} -gt 0 ]; then
  echo "Failed: ${failed[*]}"
  exit 1
fi
echo "All checks passed."
