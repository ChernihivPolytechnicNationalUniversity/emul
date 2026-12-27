#include <ArduinoOTA.h>
#include <ESP8266HTTPUpdateServer.h>
#include <ESP8266WebServer.h>
#include <ESP8266WiFi.h>

ESP8266WebServer server(80);
ESP8266HTTPUpdateServer updater;

void setup() {
  Serial.begin(115200);
  Serial.println("version 1");
  WiFi.mode(WIFI_STA);
  WiFi.begin("emul", "");
  while (WiFi.status() != WL_CONNECTED) delay(50);
  Serial.print("address ");
  Serial.println(WiFi.localIP());
  ArduinoOTA.setPassword("ota-pass");
  ArduinoOTA.onError([](ota_error_t e) { Serial.printf("ota error %u\n", e); });
  ArduinoOTA.begin();
  updater.setup(&server, "/update");
  server.on("/", [] { server.send(200, "text/html", "<h1>Version 1</h1>"); });
  server.begin();
}

void loop() {
  ArduinoOTA.handle();
  server.handleClient();
}
