#include <ESP8266WebServer.h>
#include <ESP8266WiFi.h>
#include <ESP8266mDNS.h>
#include <WiFiUdp.h>
#include <time.h>

ESP8266WebServer server(80);
WiFiUDP udp;
bool told = false;

void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  WiFi.hostname("lamp");
  WiFi.begin("emul");
  while (WiFi.status() != WL_CONNECTED) delay(50);
  configTime(0, 0, "pool.ntp.org");
  IPAddress found;
  Serial.print("computer ");
  Serial.println(WiFi.hostByName("computer-1.lan", found) ? found.toString() : "unknown");
  Serial.print("nobody ");
  Serial.println(WiFi.hostByName("nobody.example", found) ? found.toString() : "unknown");
  MDNS.begin("lamp");
  MDNS.addService("http", "tcp", 80);
  udp.begin(4210);
  server.on("/", []() { server.send(200, "text/plain", "hello from lamp"); });
  server.begin();
  Serial.println("ready");
}

void loop() {
  MDNS.update();
  server.handleClient();
  time_t now = time(nullptr);
  if (!told && now > 1000000000) {
    told = true;
    Serial.print("time ");
    Serial.println((unsigned long)now);
  }
  char text[128];
  if (udp.parsePacket()) {
    int n = udp.read(text, sizeof(text) - 1);
    text[n] = 0;
    udp.beginPacket(udp.remoteIP(), udp.remotePort());
    udp.print("echo ");
    udp.print(text);
    udp.endPacket();
  }
}
