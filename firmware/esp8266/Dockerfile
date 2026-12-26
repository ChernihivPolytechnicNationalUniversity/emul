FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git python3 ca-certificates curl openssl \
  && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL https://raw.githubusercontent.com/arduino/arduino-cli/master/install.sh | BINDIR=/usr/local/bin sh
ENV ARDUINO_BOARD_MANAGER_ADDITIONAL_URLS=https://arduino.esp8266.com/stable/package_esp8266com_index.json
RUN arduino-cli core update-index && arduino-cli core install esp8266:esp8266@3.1.2
RUN arduino-cli lib install PubSubClient@2.8 WebSockets@2.6.1 "Painless Mesh@1.5.7" ESPAsyncTCP@1.2.4 SimpleFTPServer@3.0.4
