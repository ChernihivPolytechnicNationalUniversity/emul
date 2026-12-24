const int PIXELS = D1;
const int COUNT = 8;
const int FULL_SCALE = 1024;

byte colors[COUNT * 3];

uint32_t IRAM_ATTR cycles() {
  uint32_t count;
  __asm__ __volatile__("rsr %0, ccount" : "=a"(count));
  return count;
}

void IRAM_ATTR sendColors() {
  noInterrupts();
  uint32_t started = cycles() - 100;
  for (byte value : colors)
    for (int mask = 0x80; mask; mask >>= 1) {
      uint32_t high = value & mask ? 50 : 28;
      while (cycles() - started < 100) {}
      started = cycles();
      GPOS = 1 << PIXELS;
      while (cycles() - started < high) {}
      GPOC = 1 << PIXELS;
    }
  interrupts();
}

void setup() {
  Serial.begin(115200);
  Serial.println();
  pinMode(PIXELS, OUTPUT);
}

void loop() {
  int code = analogRead(A0);
  int lit = code * COUNT / FULL_SCALE;
  for (int i = 0; i < COUNT; i++) {
    colors[i * 3] = i < lit && i < 6 ? 255 : 0;
    colors[i * 3 + 1] = i < lit && i >= 4 ? 255 : 0;
    colors[i * 3 + 2] = 0;
  }
  sendColors();
  Serial.printf("code %d, %d pixels\n", code, lit);
  delay(200);
}
