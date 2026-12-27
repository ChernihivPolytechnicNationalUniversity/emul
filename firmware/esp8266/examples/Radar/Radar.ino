#include <ESP8266WebServer.h>
#include <ESP8266WiFi.h>
#include <Servo.h>
#include <Wire.h>

#include "page.h"

const char *WIFI_NAME = "emul";
const char *WIFI_PASSWORD = "";

const int DISPLAY_SCL = D1;
const int DISPLAY_SDA = D2;
const int SERVO = D4;
const int TRIG = D5;
const int ECHO = D6;
const int RING = D7;

const int STEP_DEGREES = 5;
const int STEPS = 180 / STEP_DEGREES + 1;
const unsigned long STEP_MS = 120;
const int RANGE_CM = 200;
const unsigned long LONGEST_ECHO_US = 15000;

ESP8266WebServer server(80);
Servo servo;
int distances[STEPS];
int heading = 0;
int direction = 1;
bool sweeping = true;

int measure() {
  digitalWrite(TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  return pulseIn(ECHO, HIGH, LONGEST_ECHO_US) * 0.0343 / 2 + 0.5;
}

const int PIXELS = 12;
const int CLOSEST_CM = 10;
const int NEAR_CM = 40;
const int FAR_CM = 90;
byte ring[PIXELS * 3];

uint32_t IRAM_ATTR cycles() {
  uint32_t count;
  __asm__ __volatile__("rsr %0, ccount" : "=a"(count));
  return count;
}

void IRAM_ATTR sendRing() {
  noInterrupts();
  uint32_t started = cycles() - 100;
  for (byte value : ring)
    for (int mask = 0x80; mask; mask >>= 1) {
      uint32_t high = value & mask ? 50 : 28;
      while (cycles() - started < 100) {}
      started = cycles();
      GPOS = 1 << RING;
      while (cycles() - started < high) {}
      GPOC = 1 << RING;
    }
  interrupts();
}

void showRing(int cm) {
  int near = cm ? constrain(map(cm, CLOSEST_CM, RANGE_CM, PIXELS, 1), 1, PIXELS) : 0;
  bool green = cm > NEAR_CM;
  bool red = cm <= FAR_CM;
  for (int i = 0; i < PIXELS; i++) {
    ring[i * 3] = i < near && green ? 255 : 0;
    ring[i * 3 + 1] = i < near && red ? 255 : 0;
  }
  sendRing();
}

const byte DISPLAY_ADDRESS = 0x3C;
const int WIDTH = 128;
const int HEIGHT = 64;
const int PAGES = HEIGHT / 8;
const int CHUNK = 32;
const byte DIGITS[][5] = {
  {0x3E, 0x51, 0x49, 0x45, 0x3E}, {0x00, 0x42, 0x7F, 0x40, 0x00}, {0x42, 0x61, 0x51, 0x49, 0x46}, {0x21, 0x41, 0x45, 0x4B, 0x31},
  {0x18, 0x14, 0x12, 0x7F, 0x10}, {0x27, 0x45, 0x45, 0x45, 0x39}, {0x3C, 0x4A, 0x49, 0x49, 0x30}, {0x01, 0x71, 0x09, 0x05, 0x03},
  {0x36, 0x49, 0x49, 0x49, 0x36}, {0x06, 0x49, 0x49, 0x29, 0x1E},
};

byte grid[PAGES][WIDTH];
byte frame[PAGES][WIDTH];
byte shown[PAGES][WIDTH];

void command(std::initializer_list<int> bytes) {
  Wire.beginTransmission(DISPLAY_ADDRESS);
  Wire.write(0x00);
  for (int value : bytes) Wire.write(value);
  Wire.endTransmission();
}

void dot(byte *pixels, int x, int y) {
  if (x >= 0 && x < WIDTH && y >= 0 && y < HEIGHT) pixels[y / 8 * WIDTH + x] |= 1 << y % 8;
}

void polar(int degrees, float radius, int &x, int &y) {
  float angle = degrees * PI / 180;
  x = lroundf(WIDTH / 2 - cosf(angle) * radius);
  y = lroundf(HEIGHT - 1 - sinf(angle) * radius);
}

void drawNumber(int number, int right) {
  do {
    right -= 6;
    for (int i = 0; i < 5; i++) frame[0][right + i] = DIGITS[number % 10][i];
    number /= 10;
  } while (number);
}

void drawGrid() {
  int x, y;
  for (int radius : {31, 63})
    for (int degrees = 0; degrees <= 180; degrees += 4) {
      polar(degrees, radius, x, y);
      dot(grid[0], x, y);
    }
}

void showDisplay() {
  for (int page = 0; page < PAGES; page++) {
    int first = 0, last = WIDTH - 1;
    while (first < WIDTH && frame[page][first] == shown[page][first]) first++;
    if (first == WIDTH) continue;
    while (frame[page][last] == shown[page][last]) last--;
    command({0x21, first, last, 0x22, page, page});
    for (int x = first; x <= last; x += CHUNK) {
      Wire.beginTransmission(DISPLAY_ADDRESS);
      Wire.write(0x40);
      Wire.write(&frame[page][x], min(CHUNK, last - x + 1));
      Wire.endTransmission();
    }
    memcpy(shown[page], frame[page], WIDTH);
  }
}

void drawRadar() {
  int x, y;
  memcpy(frame, grid, sizeof frame);
  for (int radius = 0; radius < HEIGHT; radius++) {
    polar(heading * STEP_DEGREES, radius, x, y);
    dot(frame[0], x, y);
  }
  for (int step = 0; step < STEPS; step++) {
    if (!distances[step] || distances[step] > RANGE_CM) continue;
    polar(step * STEP_DEGREES, distances[step] * 63.0 / RANGE_CM, x, y);
    for (int dx = -1; dx <= 1; dx++)
      for (int dy = -1; dy <= 1; dy++) dot(frame[0], x + dx, y + dy);
  }
  drawNumber(distances[heading], 22);
  drawNumber(heading * STEP_DEGREES, WIDTH - 3);
  showDisplay();
}

void startDisplay() {
  Wire.begin(DISPLAY_SDA, DISPLAY_SCL);
  Wire.setClock(400000);
  command({0xAE, 0xA8, 0x3F, 0xD3, 0x00, 0x40, 0xA1, 0xC8, 0xDA, 0x12, 0x20, 0x00, 0x8D, 0x14, 0xA4, 0xA6});
  memset(shown, 0xFF, sizeof shown);
  drawGrid();
  drawRadar();
  command({0xAF});
}

void sendScan() {
  String json = "{\"angle\":" + String(heading * STEP_DEGREES) + ",\"step\":" + STEP_DEGREES + ",\"range\":" + RANGE_CM;
  json += ",\"back\":" + String(direction < 0 ? "true" : "false") + ",\"sweeping\":" + (sweeping ? "true" : "false") + ",\"cm\":[";
  for (int step = 0; step < STEPS; step++) json += (step ? "," : "") + String(distances[step]);
  server.send(200, "application/json", json + "]}");
}

void toggle() {
  sweeping = !sweeping;
  server.send(204);
}

void setup() {
  Serial.begin(115200);
  Serial.println();
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);
  pinMode(RING, OUTPUT);
  servo.attach(SERVO, 1000, 2000);
  servo.write(0);
  startDisplay();
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_NAME, WIFI_PASSWORD);
  server.on("/", HTTP_GET, [] { server.send_P(200, "text/html", PAGE); });
  server.on("/scan", HTTP_GET, sendScan);
  server.on("/toggle", HTTP_POST, toggle);
  server.begin();
}

void loop() {
  static unsigned long stepped = 0;
  static bool online = false;
  server.handleClient();
  if (!online && WiFi.status() == WL_CONNECTED) {
    online = true;
    Serial.print("Open http://");
    Serial.println(WiFi.localIP());
  }
  if (millis() - stepped < STEP_MS) {
    delay(5);
    return;
  }
  stepped = millis();
  if (sweeping) {
    if (heading + direction < 0 || heading + direction >= STEPS) direction = -direction;
    heading += direction;
    servo.write(heading * STEP_DEGREES);
  }
  distances[heading] = measure();
  drawRadar();
  showRing(distances[heading]);
}
