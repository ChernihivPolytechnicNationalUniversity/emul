#!/bin/sh
# Lay ST's HAL and CMSIS out under one root, the way build.ts expects them:
#
#   $ST/core/Include            CMSIS core headers
#   $ST/<family>/hal/{Inc,Src}  the HAL driver
#   $ST/<family>/cmsis/Include  device headers (stm32f4xx.h, …)
#   $ST/tinyusb/src             TinyUSB's device stack (MIT), compiled into a program that
#                               includes tusb.h (build.ts)
#
# Pinned to release tags and the commits they name; a bump here is a bump for every build.
set -eu
ST=${1:-/opt/st}
clone() {
  git -c advice.detachedHead=false clone -q --depth 1 -b "$2" "https://github.com/$1" "$4"
  [ "$(git -C "$4" rev-parse HEAD)" = "$3" ] || { echo "$1 $2 is no longer $3" >&2; exit 1; }
  rm -rf "$4/.git"
}
clone STMicroelectronics/cmsis-core v5.9.0_20250520 b7487de1303e2eb77c402432e368691e9dcfb5f0 "$ST/core.git"
mkdir -p "$ST/core" && mv "$ST/core.git/Core/Include" "$ST/core.git/LICENSE.md" "$ST/core/" && rm -rf "$ST/core.git"
clone STMicroelectronics/stm32f4xx-hal-driver v1.8.5 b6f0ed3829f3829eb358a2e7417d80bba1a42db7 "$ST/f4/hal"
clone STMicroelectronics/cmsis-device-f4 v2.6.11 0fa0e489e053fa1ca7790bb40b4d76458f64c55d "$ST/f4/cmsis"
clone STMicroelectronics/stm32f7xx-hal-driver v1.3.3 e1446fa12ffda80ea1016faf349e45b2047fff12 "$ST/f7/hal"
clone STMicroelectronics/cmsis-device-f7 v1.2.10 2352e888e821aa0f4fe549bd5ea81d29c67a3222 "$ST/f7/cmsis"
clone STMicroelectronics/stm32l4xx-hal-driver v1.13.6 047a8610c7dc0dcfdb4cd63b86cd3a2cbd3e5899 "$ST/l4/hal"
clone STMicroelectronics/cmsis-device-l4 v1.7.5 dc04e41afbd7c204cd09f2fa5dd29658efbaff6c "$ST/l4/cmsis"
clone hathach/tinyusb 0.21.0 dae3f9a366bfcddbf9dcf1b48d7500286a849539 "$ST/tinyusb.git"
mkdir -p "$ST/tinyusb" && mv "$ST/tinyusb.git/src" "$ST/tinyusb.git/LICENSE" "$ST/tinyusb/" && rm -rf "$ST/tinyusb.git"
# Only headers and sources are needed at run time, and the licence they are handed on under.
for dir in "$ST"/[fl]*/hal "$ST"/[fl]*/cmsis; do
  find "$dir" -mindepth 1 -maxdepth 1 ! -name Include ! -name Inc ! -name Src ! -name LICENSE.md -exec rm -rf {} \;
done
