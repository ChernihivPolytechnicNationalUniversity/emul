#include <Wire.h>

const int SDA_PIN = 0;
const int SCL_PIN = 2;
const byte DISPLAY_ADDRESS = 0x3C;
const int WIDTH = 128;
const int PAGES = 8;
const int SCALE = 4;
const int GLYPH_WIDTH = 5;
const int BYTES_PER_WRITE = 16;

const byte GLYPHS[][GLYPH_WIDTH] = {
  {0x3E, 0x51, 0x49, 0x45, 0x3E}, {0x00, 0x42, 0x7F, 0x40, 0x00}, {0x42, 0x61, 0x51, 0x49, 0x46}, {0x21, 0x41, 0x45, 0x4B, 0x31},
  {0x18, 0x14, 0x12, 0x7F, 0x10}, {0x27, 0x45, 0x45, 0x45, 0x39}, {0x3C, 0x4A, 0x49, 0x49, 0x30}, {0x01, 0x71, 0x09, 0x05, 0x03},
  {0x36, 0x49, 0x49, 0x49, 0x36}, {0x06, 0x49, 0x49, 0x29, 0x1E}, {0x00, 0x36, 0x36, 0x00, 0x00},
};
const int COLON = 10;

byte screen[WIDTH * PAGES];

void command(std::initializer_list<byte> bytes) {
  Wire.beginTransmission(DISPLAY_ADDRESS);
  Wire.write(0x00);
  for (byte value : bytes) Wire.write(value);
  Wire.endTransmission();
}

void drawGlyph(int glyph, int left, int top) {
  for (int column = 0; column < GLYPH_WIDTH * SCALE; column++)
    for (int row = 0; row < 7 * SCALE; row++)
      if (GLYPHS[glyph][column / SCALE] >> (row / SCALE) & 1) screen[left + column + (top + row) / 8 * WIDTH] |= 1 << (top + row) % 8;
}

void showScreen() {
  command({0x21, 0, WIDTH - 1, 0x22, 0, PAGES - 1});
  for (size_t at = 0; at < sizeof screen; at += BYTES_PER_WRITE) {
    Wire.beginTransmission(DISPLAY_ADDRESS);
    Wire.write(0x40);
    Wire.write(screen + at, BYTES_PER_WRITE);
    Wire.endTransmission();
  }
}

void showTime(unsigned long seconds) {
  const int glyphs[] = {int(seconds / 600 % 6), int(seconds / 60 % 10), COLON, int(seconds / 10 % 6), int(seconds % 10)};
  memset(screen, 0, sizeof screen);
  for (int i = 0; i < 5; i++) drawGlyph(glyphs[i], 6 + i * (GLYPH_WIDTH + 1) * SCALE, 18);
  showScreen();
}

void setup() {
  Wire.begin(SDA_PIN, SCL_PIN);
  Wire.setClock(400000);
  command({0xAE, 0xA8, 0x3F, 0xD3, 0x00, 0x40, 0xA1, 0xC8, 0xDA, 0x12, 0x20, 0x00, 0x8D, 0x14, 0xA4, 0xA6});
  showTime(0);
  command({0xAF});
}

void loop() {
  static unsigned long shown = 0;
  unsigned long seconds = millis() / 1000;
  if (seconds != shown) {
    shown = seconds;
    showTime(seconds);
  }
  delay(10);
}
