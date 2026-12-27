#include <core_esp8266_i2s.h>

void put(uint8_t v) {
  uint32_t word = 0;
  for (int bit = 7; bit >= 0; bit--) word = (word << 4) | ((v >> bit) & 1 ? 0b1100 : 0b1000);
  i2s_write_sample(word);
}

void pixel(uint8_t red, uint8_t green, uint8_t blue) {
  put(green);
  put(red);
  put(blue);
}

void setup() {
  Serial.begin(115200, SERIAL_8N1, SERIAL_TX_ONLY);
  i2s_rxtxdrive_begin(false, true, false, false);
  i2s_set_dividers(5, 10);
  pixel(255, 0, 0);
  pixel(0, 64, 0);
  pixel(1, 2, 200);
  for (int i = 0; i < 64; i++) i2s_write_sample(0);
  Serial.println("shown");
}

void loop() {}
