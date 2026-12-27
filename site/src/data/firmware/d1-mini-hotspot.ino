#include <ESP8266WebServer.h>
#include <ESP8266WiFi.h>

const char *NETWORK_NAME = "d1-mini";
const char *NETWORK_PASSWORD = "sunflower";
const int LONGEST = 255;

ESP8266WebServer server(80);
int percent = 0;

void showPage() {
  String page = "<!doctype html><meta name=viewport content='width=device-width'><title>Night light</title>"
                "<style>body{font-family:sans-serif;text-align:center;padding:1rem}"
                "a{display:inline-block;margin:.25rem;padding:.6rem 1.2rem;border:1px solid}</style>"
                "<h1>Brightness ";
  page += percent;
  page += "%</h1><a href='/set?percent=0'>Off</a><a href='/set?percent=20'>Dim</a><a href='/set?percent=100'>Full</a><p>Phones here: ";
  page += WiFi.softAPgetStationNum();
  server.send(200, "text/html", page);
}

void setBrightness() {
  percent = constrain(server.arg("percent").toInt(), 0, 100);
  analogWrite(LED_BUILTIN, LONGEST - LONGEST * percent / 100);
  Serial.printf("Brightness %d%%\n", percent);
  server.sendHeader("Location", "/");
  server.send(303);
}

void setup() {
  Serial.begin(115200);
  Serial.println();
  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, HIGH);
  WiFi.mode(WIFI_AP);
  WiFi.softAP(NETWORK_NAME, NETWORK_PASSWORD);
  Serial.print("Open http://");
  Serial.println(WiFi.softAPIP());
  server.on("/", HTTP_GET, showPage);
  server.on("/set", HTTP_GET, setBrightness);
  server.begin();
}

void loop() {
  server.handleClient();
}
