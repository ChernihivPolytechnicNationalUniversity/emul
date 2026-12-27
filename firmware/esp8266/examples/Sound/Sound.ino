#include <core_esp8266_i2s.h>

uint32_t sent = 0;

void play(uint32_t rate, int ms) {
  i2s_set_rate(rate);
  Serial.printf("rate %d\n", (int)i2s_get_real_rate());
  uint32_t from = millis();
  while (millis() - from < (uint32_t)ms) {
    i2s_write_lr(sent & 0x7fff, 0x4000 | (sent & 0xff));
    sent++;
  }
}

void setup() {
  Serial.begin(115200, SERIAL_8N1, SERIAL_TX_ONLY);
  pinMode(5, OUTPUT);
  Serial.println(i2s_rxtx_begin(true, true) ? "begin" : "no memory");
  play(44100, 50);
  digitalWrite(5, HIGH);
  play(8000, 50);
  digitalWrite(5, LOW);
  Serial.printf("sent %u\n", sent);
  int16_t l, r;
  for (int i = 0; i < 700; i++) i2s_read_sample(&l, &r, true);
  int good = 0;
  int16_t was = l;
  for (int i = 0; i < 100; i++) {
    i2s_write_lr(sent & 0x7fff, 0x4000 | (sent & 0xff));
    sent++;
    i2s_read_sample(&l, &r, true);
    if (l == (int16_t)(was + 1) && r == (0x4000 | (l & 0xff))) good++;
    was = l;
  }
  Serial.printf("good %d last %d\n", good, l);
  i2s_end();
  Serial.println("end");
}

void loop() {}
