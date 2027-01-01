#!/usr/bin/env bash
set -euo pipefail
: "${BL_SDK_BASE:?the root of the Bouffalo SDK}"
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
out=${1:-$root/site/public/firmware}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$out"
for source in "${SOURCES:-$root/site/src/data/firmware}"/m0s-dock-*.c; do
  name=$(basename "$source" .c)
  rm -rf "$work/app"
  mkdir "$work/app"
  cp "$here/CMakeLists.txt" "$here/Makefile" "$work/app/"
  cp "$source" "$work/app/main.c"
  [[ ! -f "$here/$name.defconfig" ]] || cp "$here/$name.defconfig" "$work/app/defconfig"
  [[ ! -d "$here/$name" ]] || cp "$here/$name"/* "$work/app/"
  make -C "$work/app" CHIP=bl616 BOARD=bl616dk > "$work/$name.log" 2>&1 || { grep -m 5 -A 3 "error:\|undefined\|multiple def\|overflow" "$work/$name.log" || tail -30 "$work/$name.log"; exit 1; }
  cp "$work/app/build/build_out/lesson_bl616.bin" "$out/$name.bin"
  echo "$name.bin"
done
