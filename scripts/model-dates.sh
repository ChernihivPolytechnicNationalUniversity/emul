#!/bin/sh
set -e
out=site/src/data/model-dates.json
{
  echo "{"
  sep=""
  for f in src/schematic/components/*.ts; do
    d=$(git log -1 --format=%cs -- "$f")
    [ -n "$d" ] || continue
    printf '%s "%s": "%s"' "$sep" "$(basename "$f" .ts)" "$d"
    sep=",
"
  done
  echo
  echo "}"
} > "$out"
echo "wrote $out"
