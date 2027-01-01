#!/bin/sh
set -eu
ROOT=${1:-/opt/rp2350}
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
fetch() { curl -fsSL "$1" -o "$TMP/$3"; echo "$2  $TMP/$3" | sha256sum -c - >/dev/null; }
keep() { for path; do mkdir -p "$ROOT/core/$(dirname "$path")"; mv "$TMP/rp2040-6.5.0/$path" "$ROOT/core/$path"; done; }

mkdir -p "$ROOT/core" "$ROOT/libraries"
case $(uname -m) in
  x86_64) HOST=x86_64-linux-gnu ARM=c61d50abd186f5e222fb6003ac1c3d657f4716a408d2efe4316020709714ff68 RISCV=efa35f24e7e86909a760b2508165a1886014dbb2bb752b7d19b212cd0941e735 ;;
  aarch64) HOST=aarch64-linux-gnu ARM=7904fad29f5d75891a1e86e3ba321e1eb20cd3a6d125a9919c2a462d80960973 RISCV=23807ba9d5475b6ee0c3a7c1744af0794d3e2b7dd72f32a9763580ff9843aad7 ;;
  *) echo "no RP2350 toolchain for $(uname -m)" >&2; exit 1 ;;
esac
fetch https://github.com/earlephilhower/arduino-pico/releases/download/6.5.0/rp2040-6.5.0.zip 87c6437523300457c18ccfa915142386497e7a05f8357dc9fcba328a4c413d21 core.zip
unzip -q "$TMP/core.zip" -d "$TMP"

only() { dir=$1; shift; for name; do set -- "$@" ! -name "$name"; shift; done; find "$dir" -mindepth 1 -maxdepth 1 "$@" -exec rm -rf {} +; }
toolchain() {
  mkdir -p "$ROOT/$1"
  fetch "https://github.com/earlephilhower/pico-quick-toolchain/releases/download/5.0.0/$HOST.$2-78c24be.260719.tar.gz" "$3" gcc.tar.gz
  tar xzf "$TMP/gcc.tar.gz" -C "$ROOT/$1" --strip-components=1
  cd "$ROOT/$1"
  GCC=gcc/$2/16.1.0
  rm -rf share include patches lib/libcc1.* libexec/$GCC/plugin libexec/$GCC/install-tools libexec/$GCC/g++-mapper-server libexec/$GCC/lto-wrapper
  rm -f bin/*-gdb* bin/*-gcov* bin/*-gprof bin/*-objdump "$2/bin/objdump"
  only lib/$GCC include include-fixed "${4%%/*}"
  only "$2/lib" "${4%%/*}"
  only "$2/lib/$4" crt0.o libc.a libm.a libstdc++.a ${5:+"$5"}
  only "$2/include/c++/16.1.0/$2" bits ext "${4%%/*}"
  rm -rf lib/$GCC/thumb/autofp "$2/include/c++/16.1.0/$2/thumb/autofp"
  for archive in "$2/lib/$4"/*.a "lib/$GCC/$4"/*.a; do "bin/$2-objcopy" --strip-debug --keep-section=.debug_frame "$archive"; done
}
toolchain toolchain arm-none-eabi "$ARM" thumb
toolchain toolchain-riscv riscv32-unknown-elf "$RISCV" rv32imac/ilp32 libgloss.a

cd "$TMP/rp2040-6.5.0"
rm -rf pico-sdk/src/rp2040 pico-sdk/src/host libraries/*/examples libraries/*/docs libraries/*/extras libraries/*BLE libraries/*BT libraries/BTstackLib libraries/Bluetooth* libraries/HID_Bluetooth libraries/iLabs_* libraries/ESPHost libraries/Adafruit_TinyUSB_Arduino libraries/lwIP_ESPHost libraries/rp2040 libraries/rp2350
find pico-sdk/src -type f \( -name '*.svd' -o -name '*.bazel' -o -name 'CMakeLists.txt' -o -name '*.cmake' \) -delete
find pico-sdk/lib/btstack -type f ! -name '*.h' ! -name LICENSE -delete
keep LICENSE ArduinoCore-API/LICENSE ArduinoCore-API/api cores include libraries variants/generic variants/rpipico2 variants/rpipico2w boot2/rp2350 boot2/rp2350-riscv lib/core_inc.txt lib/core_wrap.txt lib/platform_def.txt lib/platform_undefined.txt lib/rp2350 lib/rp2350-riscv
keep pico-sdk/LICENSE.TXT pico-sdk/src pico-sdk/lib/tinyusb/LICENSE pico-sdk/lib/tinyusb/src pico-sdk/lib/lwip/COPYING pico-sdk/lib/lwip/src
keep pico-sdk/lib/cyw43-driver/LICENSE pico-sdk/lib/cyw43-driver/LICENSE.RP pico-sdk/lib/cyw43-driver/src
keep pico-sdk/lib/btstack/LICENSE pico-sdk/lib/btstack/src pico-sdk/lib/btstack/platform/embedded
rm "$ROOT/core/lib/rp2350/liblwip-bt.a" "$ROOT/core/lib/rp2350-riscv/liblwip-bt.a"
