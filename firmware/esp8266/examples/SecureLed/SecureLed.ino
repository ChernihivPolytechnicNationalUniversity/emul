#include <ESP8266WebServerSecure.h>
#include <ESP8266WiFi.h>
#include "cert.h"

BearSSL::ESP8266WebServerSecure server(443);

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
  WiFi.mode(WIFI_STA);
  WiFi.begin("emul", "");
  while (WiFi.status() != WL_CONNECTED) delay(50);
  Serial.print("address ");
  Serial.println(WiFi.localIP());
  server.getServer().setRSACert(new BearSSL::X509List(CERT), new BearSSL::PrivateKey(KEY));
  server.on("/", [] { server.send(200, "text/html", "<h1>Secure lamp</h1><a href='/on'>On</a>"); });
  server.on("/on", [] { digitalWrite(LED_BUILTIN, LOW); server.send(200, "text/plain", "lit"); });
  server.begin();
}

void loop() {
  server.handleClient();
}
