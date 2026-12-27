#include <ESP8266WiFi.h>

void setup() {
  Serial.begin(115200);
  Serial.println(WiFi.macAddress());
  WiFi.mode(WIFI_STA);
  Serial.print("networks ");
  Serial.println(WiFi.scanNetworks());
  WiFi.begin("emul", "password");
  for (int i = 0; i < 4 && WiFi.status() != WL_CONNECTED; i++) delay(500);
  Serial.print("status ");
  Serial.println(WiFi.status());
}

void loop() {}
