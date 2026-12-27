#include <ESP8266WiFi.h>
#include <ESP8266WebServer.h>

ESP8266WebServer server(80);
String page;
unsigned long last;

void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  WiFi.begin("emul", "");
  server.on("/", []() { server.send(200, "text/plain", page); });
  while (page.length() < 4000) page += ".";
  server.begin();
}

void loop() {
  server.handleClient();
  if (millis() - last < 500) return;
  last = millis();
  Serial.printf("status %d rssi %d\n", WiFi.status(), WiFi.RSSI());
}
