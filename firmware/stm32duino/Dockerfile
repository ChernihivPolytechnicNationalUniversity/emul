# STM32duino (ST's Arduino core) sketches for the USB tests: arduino-cli v1.5.1 with the
# STMicroelectronics:stm32 platform 3.0.0 and the toolchain it pins (xPack GCC 14.2.1), as the
# Arduino IDE installs them. Test images only: the build service does not build STM32duino sketches.
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*
ARG CLI=1.5.1
RUN curl -fsSL "https://github.com/arduino/arduino-cli/releases/download/v${CLI}/arduino-cli_${CLI}_Linux_$(dpkg --print-architecture | sed 's/amd64/64bit/;s/arm64/ARM64/').tar.gz" | tar xz -C /usr/local/bin arduino-cli
ENV ARDUINO_DIRECTORIES_DATA=/opt/arduino15 ARDUINO_DIRECTORIES_USER=/opt/sketchbook
RUN arduino-cli config init \
  && arduino-cli config add board_manager.additional_urls https://github.com/stm32duino/BoardManagerFiles/raw/main/package_stmicroelectronics_index.json \
  && arduino-cli core update-index \
  && arduino-cli core install STMicroelectronics:stm32@3.0.0 \
  && chmod -R a+rX /opt/arduino15
