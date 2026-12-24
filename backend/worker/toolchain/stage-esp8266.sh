#!/bin/sh
set -eu
ROOT=${1:-/opt/esp8266}
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
fetch() { curl -fsSL "$1" -o "$TMP/$3"; echo "$2  $TMP/$3" | sha256sum -c - >/dev/null; }
clone() { git -c advice.detachedHead=false clone -q --depth 1 -b "$2" "$1" "$ROOT/libraries/$3"; rm -rf "$ROOT/libraries/$3/.git" "$ROOT/libraries/$3/examples"; }

mkdir -p "$ROOT/libraries" "$ROOT/toolchain"
case $(uname -m) in
  x86_64) HOST=x86_64-linux-gnu SUM=89d21f38a516e34e0bb44df7e30ef6b1bc2f7f125aae3b7986e5cae545a3ed83 ;;
  aarch64) HOST=aarch64-linux-gnu SUM=1c8a1c35a9c94e5b5e28ad44722e37724b8ea6f243a327497d1c57dc9774b1e9 ;;
  *) echo "no ESP8266 toolchain for $(uname -m)" >&2; exit 1 ;;
esac
fetch "https://github.com/earlephilhower/esp-quick-toolchain/releases/download/3.1.0-gcc10.3/$HOST.xtensa-lx106-elf-e5f9fec.220621.tar.gz" "$SUM" gcc.tar.gz
tar xzf "$TMP/gcc.tar.gz" -C "$ROOT/toolchain" --strip-components=1
fetch https://github.com/esp8266/Arduino/releases/download/3.1.2/esp8266-3.1.2.zip b3f47686d7783c120c2f10bf82788f921c53db8642cc87012599abb6e335b182 core.zip
unzip -q "$TMP/core.zip" -d "$TMP"
mv "$TMP/esp8266-3.1.2" "$ROOT/core"
rm -rf "$ROOT"/core/libraries/*/examples "$ROOT/core/tests"

clone https://github.com/knolleary/pubsubclient v2.8 PubSubClient
clone https://github.com/Links2004/arduinoWebSockets 2.6.1 WebSockets
clone https://gitlab.com/painlessMesh/painlessMesh.git v1.5.7 PainlessMesh
clone https://github.com/dvarrel/ESPAsyncTCP 1.2.4 ESPAsyncTCP
clone https://github.com/xreef/SimpleFTPServer v3.0.4 SimpleFTPServer
clone https://github.com/bblanchon/ArduinoJson v7.4.3 ArduinoJson
clone https://github.com/arkhipenko/TaskScheduler v4.1.2 TaskScheduler
