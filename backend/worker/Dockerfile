# The build worker: Node for the queue, GNU Arm Embedded (Debian's gcc-arm-none-eabi 12.2 with
# newlib, nano included, and libstdc++ built against both) for the compiling, ST's HAL and CMSIS pinned by tag and compiled once
# per chip into libhal.a, so a student's build only compiles the student's files. AVR targets
# build with Debian's gcc-avr 5.4 and avr-libc, the same as firmware/avr's test image; a sketch
# (.ino) with ArduinoCore-avr and the libraries stage-arduino.sh pins. PIC16 targets build C with
# SDCC 4.4 (pic14 only, with its "non-free" device headers and libraries derived from Microchip's)
# and assembly with Debian's gputils, the same as firmware/pic's test image. Rust is a pinned nightly
# with the crates of backend/worker/rust compiled per board.
ARG ESP8266=1
ARG RP2350=1

FROM debian:bookworm-slim AS sdcc
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl bzip2 g++ make bison flex libboost-dev zlib1g-dev texinfo gputils && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL https://sourceforge.net/projects/sdcc/files/sdcc/4.4.0/sdcc-src-4.4.0.tar.bz2/download | tar xj -C /tmp
WORKDIR /tmp/sdcc-4.4.0
RUN ./configure --prefix=/opt/sdcc --enable-non-free --disable-pic16-port \
      --disable-mcs51-port --disable-z80-port --disable-z180-port --disable-r2k-port --disable-r2ka-port --disable-r3ka-port \
      --disable-r800-port --disable-sm83-port --disable-tlcs90-port --disable-ez80_z80-port --disable-z80n-port --disable-ds390-port \
      --disable-ds400-port --disable-hc08-port --disable-s08-port --disable-stm8-port --disable-pdk13-port --disable-pdk14-port \
      --disable-pdk15-port --disable-mos6502-port --disable-mos65c02-port --disable-f8-port --disable-ucsim --disable-sdcdb \
    && make -j"$(nproc)" && make install

FROM node:22-bookworm-slim AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY backend/worker/package.json backend/worker/
COPY backend/shared/package.json backend/shared/
RUN pnpm install --frozen-lockfile --prod --filter emul-worker...

FROM debian:bookworm-slim AS hal
RUN apt-get update && apt-get install -y --no-install-recommends gcc-arm-none-eabi libnewlib-arm-none-eabi git ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY backend/worker/toolchain/ /toolchain/
COPY backend/worker/targets/ /targets/
RUN /toolchain/stage-st.sh /opt/st \
  && for t in /targets/stm32*; do /toolchain/build-hal.sh "${t##*/}" /targets /opt/st /opt/hal 2>/dev/null || exit 1; done \
  && /toolchain/stage-arduino.sh /opt/arduino

FROM debian:bookworm-slim AS rust-toolchain
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl gcc libc6-dev git gcc-avr binutils-avr avr-libc && rm -rf /var/lib/apt/lists/*
COPY backend/worker/toolchain/stage-rust.sh /toolchain/
RUN sh /toolchain/stage-rust.sh toolchain

FROM rust-toolchain AS rust-arm
COPY backend/worker/rust/arm/ /rust/arm/
RUN sh /toolchain/stage-rust.sh arm

FROM rust-toolchain AS rust-avr
COPY backend/worker/rust/avr/ /rust/avr/
RUN sh /toolchain/stage-rust.sh avr && sh /toolchain/stage-rust.sh slim

FROM debian:bookworm-slim AS rust
COPY --from=rust-avr /opt/rust /opt/rust
COPY --from=rust-arm /opt/rust/crates /opt/rust/crates

FROM node:22-bookworm-slim AS esp8266-0
RUN mkdir /opt/esp8266

FROM node:22-bookworm-slim AS esp8266-1
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl git unzip && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY backend/worker/toolchain/stage-esp8266.sh /toolchain/
RUN sh /toolchain/stage-esp8266.sh /opt/esp8266
COPY --from=deps /app/node_modules node_modules
COPY --from=deps /app/backend/worker/node_modules backend/worker/node_modules
COPY backend/shared/ backend/shared/
COPY backend/worker/ backend/worker/
RUN node --experimental-strip-types backend/worker/scripts/prepare-esp8266.ts

FROM esp8266-${ESP8266} AS esp8266

FROM node:22-bookworm-slim AS rp2350-0
RUN mkdir /opt/rp2350

FROM node:22-bookworm-slim AS rp2350-1
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl unzip && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY backend/worker/toolchain/stage-rp2350.sh /toolchain/
RUN sh /toolchain/stage-rp2350.sh /opt/rp2350
COPY --from=deps /app/node_modules node_modules
COPY --from=deps /app/backend/worker/node_modules backend/worker/node_modules
COPY backend/shared/ backend/shared/
COPY backend/worker/ backend/worker/
RUN node --experimental-strip-types backend/worker/scripts/prepare-rp2350.ts

FROM rp2350-${RP2350} AS rp2350

FROM node:22-bookworm-slim AS tools
RUN apt-get update && apt-get install -y --no-install-recommends gcc-arm-none-eabi libnewlib-arm-none-eabi libstdc++-arm-none-eabi-newlib gcc-avr binutils-avr avr-libc gputils gcc libc6-dev unzip ccache \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=hal /opt/st /opt/st
COPY --from=hal /opt/hal /opt/hal
COPY --from=hal /opt/arduino /opt/arduino
COPY --from=sdcc /opt/sdcc /opt/sdcc
COPY --from=esp8266 /opt/esp8266 /opt/esp8266
COPY --from=rp2350 /opt/rp2350 /opt/rp2350
COPY --from=rust /opt/rust /opt/rust
ENV PATH=/opt/sdcc/bin:$PATH
COPY --from=deps /app/node_modules node_modules
COPY --from=deps /app/backend/worker/node_modules backend/worker/node_modules
COPY --from=deps /app/backend/shared/node_modules backend/shared/node_modules
COPY backend/worker/ backend/worker/
COPY backend/shared/ backend/shared/
USER node
CMD ["node", "--experimental-strip-types", "backend/worker/src/index.ts"]

FROM debian:bookworm-slim AS machine
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl squashfs-tools && rm -rf /var/lib/apt/lists/*
COPY backend/worker/vm/stage.sh /stage.sh
RUN sh /stage.sh
COPY --from=tools / /guest
COPY backend/worker/vm/ /vm/
RUN sh /vm/wrap-compilers.sh
COPY --chmod=755 backend/worker/vm/init.sh /guest/sbin/emul-init
RUN mkdir -p /guest/job /guest/work /guest/prepared /guest/builtin && mksquashfs /guest /opt/vm/root.sqfs -quiet -no-progress -comp zstd -Xcompression-level 6

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates e2fsprogs && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=machine /opt/vm /opt/vm
COPY --from=rust /opt/rust/toolchain/bin/cargo /opt/vm/cargo
COPY --from=deps /app/node_modules node_modules
COPY --from=deps /app/backend/worker/node_modules backend/worker/node_modules
COPY --from=deps /app/backend/shared/node_modules backend/shared/node_modules
COPY backend/worker/ backend/worker/
COPY backend/shared/ backend/shared/
USER node
CMD ["node", "--experimental-strip-types", "backend/worker/src/index.ts"]
