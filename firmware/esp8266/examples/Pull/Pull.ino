#include <ESP8266WiFi.h>
#include <ESP8266httpUpdate.h>

void setup() {
  Serial.begin(115200);
  Serial.println("version 1");
  WiFi.mode(WIFI_STA);
  WiFi.begin("emul", "");
  while (WiFi.status() != WL_CONNECTED) delay(50);
  Serial.print("address ");
  Serial.println(WiFi.localIP());
  WiFiClient net;
  ESPhttpUpdate.update(net, "http://computer-1.lan/OtaNext.bin");
  Serial.println(ESPhttpUpdate.getLastErrorString());
}

void loop() {}
