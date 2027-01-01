# STM32 programs built by the build service's own code (backend/worker/src/build.ts) with the
# worker's toolchain: Debian's gcc-arm-none-eabi 12.2 with newlib, ST's HAL and CMSIS pinned by
# stage-st.sh and compiled once per chip by build-hal.sh — the worker image's `hal` stage, without
# the AVR, PIC and queue parts it does not need.
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends gcc-arm-none-eabi libnewlib-arm-none-eabi libstdc++-arm-none-eabi-newlib git ca-certificates make python3 \
  && rm -rf /var/lib/apt/lists/*
COPY backend/worker/toolchain/ /toolchain/
COPY backend/worker/targets/ /targets/
RUN /toolchain/stage-st.sh /opt/st \
  && for t in /targets/stm32*; do /toolchain/build-hal.sh "${t##*/}" /targets /opt/st /opt/hal 2>/dev/null || exit 1; done
# ST's USB device library, which STM32CubeMX copies into a USB project's Middlewares/ (pinned
# like the HAL): the test programs that use it bring it in from here (build.ts).
RUN git clone -q --depth 1 -b v2.11.6 https://github.com/STMicroelectronics/stm32-mw-usb-device /opt/st/usbd && rm -rf /opt/st/usbd/.git
# libopencm3 (LGPL-3.0, so only in this test image, never in the repo), pinned to a commit and
# built for the F4: the test programs that use its own USB stack link against it (build.ts, `make`).
RUN git clone -q https://github.com/libopencm3/libopencm3 /opt/libopencm3 \
  && git -C /opt/libopencm3 checkout -q a3977e14519e4cff8d1feb96445655465797908b \
  && make -s -C /opt/libopencm3 TARGETS=stm32/f4 -j"$(nproc)" && rm -rf /opt/libopencm3/.git
# The FreeRTOS kernel (MIT), pinned to V11.3.4.
RUN git clone -q --depth 1 -b V11.3.4 https://github.com/FreeRTOS/FreeRTOS-Kernel /opt/freertos \
  && test "$(git -C /opt/freertos rev-parse HEAD)" = 42f31723b1badb1cf23dbf05934d3d0d8ad65435 && rm -rf /opt/freertos/.git
