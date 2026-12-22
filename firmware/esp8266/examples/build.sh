#!/bin/sh
set -e
cd /w/examples
for sketch in ${SKETCHES:-*/}; do
  name=$(basename "$sketch")
  arduino-cli compile -b esp8266:esp8266:nodemcuv2 --output-dir "/tmp/out/$name" "$name" >"/tmp/$name.log" 2>&1 &
done
wait
for sketch in ${SKETCHES:-*/}; do
  name=$(basename "$sketch")
  cp "/tmp/out/$name/$name.ino.elf" /w/build/ || { cat "/tmp/$name.log"; exit 1; }
done
chown -R "$HOST_ID" /w/build
