#include <ESP8266WebServer.h>
#include <ESP8266WiFi.h>

const char *WIFI_NAME = "emul";
const char *WIFI_PASSWORD = "";
const int LED = 2;

ESP8266WebServer server(80);
bool lit = false;

void showPage() {
  String page = "<!doctype html><meta name=viewport content='width=device-width'><title>ESP-01</title>"
                "<style>body{font-family:sans-serif;text-align:center}button{font-size:1.25rem;padding:.5rem 2rem}</style>"
                "<h2>The LED is ";
  page += lit ? "on" : "off";
  page += "</h2><form method=post action=/toggle><button>";
  page += lit ? "Turn off" : "Turn on";
  page += "</button></form>";
  server.send(200, "text/html", page);
}

void toggle() {
  lit = !lit;
  digitalWrite(LED, lit ? LOW : HIGH);
  server.sendHeader("Location", "/");
  server.send(303);
}

void setup() {
  digitalWrite(LED, HIGH);
  pinMode(LED, OUTPUT);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_NAME, WIFI_PASSWORD);
  while (WiFi.status() != WL_CONNECTED) delay(100);
  server.on("/", HTTP_GET, showPage);
  server.on("/toggle", HTTP_POST, toggle);
  server.begin();
}

void loop() {
  server.handleClient();
}
