#!/bin/sh
# Build each sketch here for a Black Pill F411 with USB CDC as Serial; ELFs to firmware/stm32/build/
# as stm32duino-<sketch>.elf (tests/chips/usb-stm32duino.test.ts). Run in the emul-stm32duino image.
set -eu
here=$(dirname "$0")
out="$here/../stm32/build"
mkdir -p "$out"
FQBN="STMicroelectronics:stm32:GenF4:pnum=BLACKPILL_F411CE,usb=CDCgen,xserial=generic,opt=osstd"
for dir in "$here"/*/; do
  name=$(basename "$dir")
  [ -f "$dir/$name.ino" ] || continue
  tmp=$(mktemp -d)
  arduino-cli compile --fqbn "$FQBN" --output-dir "$tmp" "$dir" >"$out/stm32duino-$name.log" 2>&1 || { cat "$out/stm32duino-$name.log"; exit 1; }
  cp "$tmp/$name.ino.elf" "$out/stm32duino-$name.elf"
  echo "✓ stm32duino-$name: $(wc -c <"$out/stm32duino-$name.elf") B"
  rm -rf "$tmp"
done
