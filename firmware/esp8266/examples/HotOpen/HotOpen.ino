#include <ESP8266WebServer.h>
#include <ESP8266WiFi.h>

#define PASSWORD nullptr
#ifndef PASSWORD
#define PASSWORD "lamp-pass"
#endif

ESP8266WebServer server(80);

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, HIGH);
  WiFi.mode(WIFI_AP);
  Serial.println(WiFi.softAP("lamp-open", PASSWORD, 11) ? "ap ok" : "ap failed");
  Serial.println(WiFi.softAPIP());
  server.on("/", []() { server.send(200, "text/html", "<h1>Lamp setup</h1><button onclick=\"location.href='/on'\">On</button>"); });
  server.on("/on", []() {
    digitalWrite(LED_BUILTIN, LOW);
    server.send(200, "text/plain", "lit");
  });
  server.begin();
}

void loop() {
  static int before = 0;
  server.handleClient();
  int now = WiFi.softAPgetStationNum();
  if (now != before) {
    before = now;
    Serial.print("stations ");
    Serial.println(now);
  }
}
