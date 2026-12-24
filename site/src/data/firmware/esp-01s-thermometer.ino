#include <ESP8266WebServer.h>
#include <ESP8266WiFi.h>

const int SENSOR = 0;
const int BLUE_LED = 2;
const float WARM = 28.0;
const unsigned long MEASURE_MS = 1000;

const byte SKIP_ROM = 0xCC;
const byte CONVERT = 0x44;
const byte READ_SCRATCHPAD = 0xBE;

ESP8266WebServer server(80);
float temperature = NAN;
unsigned long startedAt = 0;

void lineLow() {
  digitalWrite(SENSOR, LOW);
  pinMode(SENSOR, OUTPUT);
}

void lineFree() {
  pinMode(SENSOR, INPUT);
}

bool sensorAnswers() {
  lineLow();
  delayMicroseconds(500);
  lineFree();
  delayMicroseconds(70);
  bool answered = digitalRead(SENSOR) == LOW;
  delayMicroseconds(430);
  return answered;
}

bool transferBit(bool out) {
  noInterrupts();
  lineLow();
  delayMicroseconds(3);
  if (out) lineFree();
  delayMicroseconds(9);
  bool in = digitalRead(SENSOR);
  delayMicroseconds(50);
  lineFree();
  interrupts();
  delayMicroseconds(5);
  return in;
}

byte transferByte(byte out) {
  byte in = 0;
  for (int i = 0; i < 8; i++) {
    if (transferBit(out >> i & 1)) in |= 1 << i;
  }
  return in;
}

bool checksumIsGood(const byte *data) {
  byte crc = 0;
  for (int i = 0; i < 9; i++) {
    crc ^= data[i];
    for (int bit = 0; bit < 8; bit++) crc = crc & 1 ? crc >> 1 ^ 0x8C : crc >> 1;
  }
  return crc == 0;
}

void startMeasuring() {
  startedAt = millis();
  if (!sensorAnswers()) return;
  transferByte(SKIP_ROM);
  transferByte(CONVERT);
}

float readTemperature() {
  if (!sensorAnswers()) return NAN;
  transferByte(SKIP_ROM);
  transferByte(READ_SCRATCHPAD);
  byte data[9];
  for (byte &value : data) value = transferByte(0xFF);
  if (!checksumIsGood(data)) return NAN;
  return int16_t(data[1] << 8 | data[0]) / 16.0;
}

void showPage() {
  String page = "<!doctype html><meta name=viewport content='width=device-width'>"
                "<meta http-equiv=refresh content=3><title>Room</title>"
                "<style>body{font-family:sans-serif;text-align:center}</style><h2>";
  if (isnan(temperature)) page += "No sensor";
  else page += String(temperature, 1) + " &deg;C</h2><p>" + (temperature >= WARM ? "Too warm" : "Comfortable");
  server.send(200, "text/html", page);
}

void setup() {
  digitalWrite(BLUE_LED, HIGH);
  pinMode(BLUE_LED, OUTPUT);
  WiFi.mode(WIFI_STA);
  WiFi.begin("emul", "");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  server.on("/", showPage);
  server.begin();
  startMeasuring();
}

void loop() {
  server.handleClient();
  if (millis() - startedAt < MEASURE_MS) return;
  temperature = readTemperature();
  digitalWrite(BLUE_LED, temperature >= WARM ? LOW : HIGH);
  startMeasuring();
}
