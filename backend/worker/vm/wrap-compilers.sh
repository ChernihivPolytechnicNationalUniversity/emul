#!/bin/sh
set -eu
ESP=/guest/opt/esp8266/toolchain/bin/xtensa-lx106-elf
PICO=/guest/opt/rp2350/toolchain/bin/arm-none-eabi
PICO_RISCV=/guest/opt/rp2350/toolchain-riscv/bin/riscv32-unknown-elf
for compiler in /guest/usr/bin/avr-gcc /guest/usr/bin/avr-g++ /guest/usr/bin/arm-none-eabi-gcc /guest/usr/bin/arm-none-eabi-g++ $ESP-gcc $ESP-g++ $PICO-gcc $PICO-g++ $PICO_RISCV-gcc $PICO_RISCV-g++; do
  [ -e "$compiler" ] || continue
  mv "$compiler" "$compiler.real"
  install -m 755 /vm/compiler.sh "$compiler"
done
printf '#!/bin/sh\necho >> /job/steps\nexec /opt/sdcc/bin/sdcc "$@"\n' > /guest/usr/local/bin/sdcc
chmod 755 /guest/usr/local/bin/sdcc
install -m 755 /vm/step.sh /guest/usr/local/bin/step
touch /guest/etc/ccache.conf
