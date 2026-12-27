#include <ESP8266WebServer.h>
#include <ESP8266WiFi.h>

ESP8266WebServer server(80);

void setup() {
  Serial.begin(115200);
  WiFi.persistent(false);
  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP("both-ap", "both-pass");
  Serial.printf("networks %d\n", WiFi.scanNetworks());
  for (int i = 0; i < WiFi.scanComplete(); i++) Serial.printf("found %s on %d\n", WiFi.SSID(i).c_str(), WiFi.channel(i));
  WiFi.begin("emul", "");
  while (WiFi.status() != WL_CONNECTED) delay(50);
  Serial.print("joined ");
  Serial.println(WiFi.localIP());
  server.on("/", [] { server.send(200, "text/html", "<h1>Both</h1>"); });
  server.begin();
}

void loop() {
  server.handleClient();
}
