#include <ESP8266WebServer.h>
#include <ESP8266WiFi.h>

const char *WIFI_NAME = "emul";
const char *WIFI_PASSWORD = "";
const int DATA = D2;
const unsigned long CONVERSION_MS = 750;

ESP8266WebServer server(80);
float celsius = NAN;
unsigned long convertingSince = 0;

void pullLow() {
  digitalWrite(DATA, LOW);
  pinMode(DATA, OUTPUT);
}

void release() {
  pinMode(DATA, INPUT);
}

bool resetBus() {
  pullLow();
  delayMicroseconds(480);
  release();
  delayMicroseconds(70);
  bool present = digitalRead(DATA) == LOW;
  delayMicroseconds(410);
  return present && digitalRead(DATA) == HIGH;
}

void writeByte(byte value) {
  for (int bit = 0; bit < 8; bit++) {
    bool one = value >> bit & 1;
    noInterrupts();
    pullLow();
    delayMicroseconds(one ? 6 : 60);
    release();
    interrupts();
    delayMicroseconds(one ? 64 : 10);
  }
}

byte readByte() {
  byte value = 0;
  for (int bit = 0; bit < 8; bit++) {
    noInterrupts();
    pullLow();
    delayMicroseconds(3);
    release();
    delayMicroseconds(9);
    if (digitalRead(DATA)) value |= 1 << bit;
    interrupts();
    delayMicroseconds(56);
  }
  return value;
}

byte crc8(const byte *data, int length) {
  byte crc = 0;
  while (length--) {
    crc ^= *data++;
    for (int bit = 0; bit < 8; bit++) crc = crc & 1 ? crc >> 1 ^ 0x8C : crc >> 1;
  }
  return crc;
}

void startConversion() {
  convertingSince = millis();
  if (!resetBus()) return;
  writeByte(0xCC);
  writeByte(0x44);
}

float readCelsius() {
  if (!resetBus()) return NAN;
  writeByte(0xCC);
  writeByte(0xBE);
  byte scratchpad[9];
  for (byte &value : scratchpad) value = readByte();
  if (crc8(scratchpad, 8) != scratchpad[8]) return NAN;
  return int16_t(scratchpad[1] << 8 | scratchpad[0]) / 16.0;
}

void showPage() {
  String page = "<!doctype html><meta name=viewport content='width=device-width'><meta http-equiv=refresh content=2>"
                "<title>Thermometer</title><style>body{font-family:sans-serif;text-align:center;padding:2rem}"
                "p{font-size:3rem;margin:1rem}</style><h1>Temperature</h1><p>";
  page += isnan(celsius) ? String("No sensor") : String(celsius, 1) + " &deg;C";
  page += "</p>";
  server.send(200, "text/html", page);
}

void setup() {
  Serial.begin(115200);
  Serial.println();
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_NAME, WIFI_PASSWORD);
  while (WiFi.status() != WL_CONNECTED) delay(100);
  Serial.print("Open http://");
  Serial.println(WiFi.localIP());
  server.on("/", showPage);
  server.begin();
  startConversion();
}

void loop() {
  server.handleClient();
  if (millis() - convertingSince < CONVERSION_MS) return;
  celsius = readCelsius();
  if (isnan(celsius)) Serial.println("No sensor");
  else Serial.printf("%.2f C\n", celsius);
  startConversion();
}
