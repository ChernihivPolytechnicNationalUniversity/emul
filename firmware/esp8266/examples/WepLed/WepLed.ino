#include <ESP8266WebServer.h>
#include <ESP8266WiFi.h>

ESP8266WebServer server(80);
bool lit = false;

void show() {
  String page = "<!doctype html><title>NodeMCU</title><h1>LED is ";
  page += lit ? "on" : "off";
  page += "</h1><form method=post action=/led><button>";
  page += lit ? "Turn off" : "Turn on";
  page += "</button></form>";
  server.send(200, "text/html", page);
}

void toggle() {
  lit = !lit;
  digitalWrite(LED_BUILTIN, lit ? LOW : HIGH);
  server.sendHeader("Location", "/");
  server.send(303);
}

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, HIGH);
  WiFi.mode(WIFI_STA);
  WiFi.enableInsecureWEP();
  WiFi.begin("MyHome", "12345");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  Serial.print("address ");
  Serial.println(WiFi.localIP());
  server.on("/", HTTP_GET, show);
  server.on("/led", HTTP_POST, toggle);
  server.begin();
}

void loop() {
  server.handleClient();
}
