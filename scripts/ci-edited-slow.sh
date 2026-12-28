#!/bin/sh
# Slow tests that a change since $1 edits run at once instead of at night. The rest goes to Vitest.
set -e
base=$1; shift
edited=$(git diff --name-only --diff-filter=AMR "$base" HEAD -- 'tests/*/*.test.ts' | xargs -r grep -lE '@module-tag slow|tags: \["slow"\]' || true)
if [ -z "$edited" ]; then echo "No slow test edited."; exit; fi
# shellcheck disable=SC2086
pnpm exec vitest run --project sim --project standards --tags-filter="slow && !timed" --passWithNoTests "$@" $edited
