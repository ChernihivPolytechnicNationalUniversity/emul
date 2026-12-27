#include <ESP8266WebServer.h>
#include <ESP8266WiFi.h>

const char *WIFI_NAME = "emul";
const char *WIFI_PASSWORD = "";
const int RELAY = D1;

ESP8266WebServer server(80);
bool on = false;

void showPage() {
  String page = "<!doctype html><meta name=viewport content='width=device-width'><title>Relay</title>"
                "<style>body{font-family:sans-serif;text-align:center;padding:2rem}"
                "button{font-size:1.25rem;padding:.75rem 2rem}</style><h1>The relay is ";
  page += on ? "on" : "off";
  page += "</h1><form method=post action=/toggle><button>";
  page += on ? "Turn off" : "Turn on";
  page += "</button></form>";
  server.send(200, "text/html", page);
}

void showStatus() {
  server.send(200, "application/json", on ? "{\"on\":true}" : "{\"on\":false}");
}

void toggle() {
  on = !on;
  digitalWrite(RELAY, on ? HIGH : LOW);
  Serial.println(on ? "Relay on" : "Relay off");
  server.sendHeader("Location", "/");
  server.send(303);
}

void setup() {
  pinMode(RELAY, OUTPUT);
  digitalWrite(RELAY, LOW);
  Serial.begin(115200);
  Serial.println();
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_NAME, WIFI_PASSWORD);
  while (WiFi.status() != WL_CONNECTED) delay(100);
  Serial.print("Open http://");
  Serial.println(WiFi.localIP());

  server.on("/", HTTP_GET, showPage);
  server.on("/status", HTTP_GET, showStatus);
  server.on("/toggle", HTTP_POST, toggle);
  server.begin();
}

void loop() {
  server.handleClient();
}
