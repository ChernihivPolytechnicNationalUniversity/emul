#include <ESP8266WiFi.h>
#include <TZ.h>
#include <Wire.h>
#include <time.h>

const byte DISPLAY_ADDRESS = 0x3C;
const int WIDTH = 128;
const int PAGES = 8;
const byte SEGMENTS[] = {0x3F, 0x06, 0x5B, 0x4F, 0x66, 0x6D, 0x7D, 0x07, 0x7F, 0x6F};

byte screen[WIDTH * PAGES];

void command(std::initializer_list<byte> bytes) {
  Wire.beginTransmission(DISPLAY_ADDRESS);
  Wire.write(0x00);
  for (byte value : bytes) Wire.write(value);
  Wire.endTransmission();
}

void fill(int left, int top, int width, int height) {
  for (int x = left; x < left + width; x++)
    for (int y = top; y < top + height; y++) screen[x + y / 8 * WIDTH] |= 1 << y % 8;
}

void digit(int value, int left, int top) {
  byte lit = SEGMENTS[value];
  if (lit & 0x01) fill(left + 2, top, 10, 3);
  if (lit & 0x02) fill(left + 11, top + 2, 3, 12);
  if (lit & 0x04) fill(left + 11, top + 15, 3, 12);
  if (lit & 0x08) fill(left + 2, top + 26, 10, 3);
  if (lit & 0x10) fill(left, top + 15, 3, 12);
  if (lit & 0x20) fill(left, top + 2, 3, 12);
  if (lit & 0x40) fill(left + 2, top + 13, 10, 3);
}

void pair(int value, int left, int top) {
  digit(value / 10, left, top);
  digit(value % 10, left + 18, top);
}

void showTime(const tm &now) {
  memset(screen, 0, sizeof screen);
  pair(now.tm_hour, 2, 17);
  pair(now.tm_min, 48, 17);
  pair(now.tm_sec, 94, 17);
  for (int left : {39, 85}) {
    fill(left, 25, 3, 3);
    fill(left, 36, 3, 3);
  }
  command({0x21, 0, WIDTH - 1, 0x22, 0, PAGES - 1});
  for (int at = 0; at < WIDTH * PAGES; at += 16) {
    Wire.beginTransmission(DISPLAY_ADDRESS);
    Wire.write(0x40);
    Wire.write(screen + at, 16);
    Wire.endTransmission();
  }
}

void setup() {
  Serial.begin(115200);
  Serial.println();
  Wire.begin(D2, D1);
  Wire.setClock(400000);
  command({0xAE, 0x20, 0x00, 0xA1, 0xC8, 0x8D, 0x14, 0xAF});

  WiFi.mode(WIFI_STA);
  WiFi.begin("emul", "");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  Serial.printf("Joined, address %s\n", WiFi.localIP().toString().c_str());

  configTime(TZ_Etc_UTC, "pool.ntp.org");
  while (time(nullptr) < 1000000000) delay(100);
}

void loop() {
  static time_t shown = 0;
  time_t seconds = time(nullptr);
  if (seconds != shown) {
    shown = seconds;
    tm now = *localtime(&seconds);
    showTime(now);
    char line[32];
    strftime(line, sizeof line, "%Y-%m-%d %H:%M:%S", &now);
    Serial.println(line);
  }
  delay(20);
}
