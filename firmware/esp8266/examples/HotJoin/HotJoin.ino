#include <ESP8266HTTPClient.h>
#include <ESP8266WiFi.h>

void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  WiFi.begin("lamp-ap", "lamp-pass");
  while (WiFi.status() != WL_CONNECTED) delay(50);
  Serial.print("joined ");
  Serial.println(WiFi.localIP());
}

void loop() {
  WiFiClient net;
  HTTPClient http;
  if (http.begin(net, "http://192.168.4.1/on")) {
    int code = http.GET();
    Serial.print("answer ");
    Serial.print(code);
    Serial.print(" ");
    Serial.println(code == 200 ? http.getString() : "");
    http.end();
  }
  delay(1000);
}
