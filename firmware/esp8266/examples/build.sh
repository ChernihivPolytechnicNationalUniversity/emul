#!/bin/sh
set -e
cd /w/examples
if [ ! -f SecureLed/cert.h ]; then
  openssl req -x509 -newkey rsa:2048 -nodes -days 9000 -subj /CN=lamp.local -keyout /tmp/key.pem -out /tmp/cert.pem 2>/dev/null
  { echo 'static const char CERT[] PROGMEM = R"('; cat /tmp/cert.pem; echo ')";'; echo 'static const char KEY[] PROGMEM = R"('; cat /tmp/key.pem; echo ')";'; } > SecureLed/cert.h
fi
for sketch in ${SKETCHES:-*/}; do
  name=$(basename "$sketch")
  arduino-cli compile -b "$(cat "$name/board.txt" 2>/dev/null || echo esp8266:esp8266:nodemcuv2)" --output-dir "/tmp/out/$name" "$name" >"/tmp/$name.log" 2>&1 &
done
wait
for sketch in ${SKETCHES:-*/}; do
  name=$(basename "$sketch")
  cp "/tmp/out/$name/$name.ino.elf" /w/build/ || { cat "/tmp/$name.log"; exit 1; }
  cp "/tmp/out/$name/$name.ino.bin" /w/build/
done
chown -R "$HOST_ID" /w/build SecureLed/cert.h
