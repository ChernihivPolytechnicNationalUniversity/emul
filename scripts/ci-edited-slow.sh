#!/bin/sh
# Slow tests that a change since $1 edits run at once instead of at night.
set -e
edited=$(git diff --name-only --diff-filter=AMR "$1" HEAD -- 'tests/sim/*.test.ts' 'tests/firmware/*.test.ts' | xargs -r grep -lE '@module-tag slow|tags: \["slow"\]' || true)
if [ -z "$edited" ]; then echo "No slow test edited."; exit; fi
# shellcheck disable=SC2086
pnpm exec vitest run --project sim --project firmware --tags-filter=slow --passWithNoTests $edited
