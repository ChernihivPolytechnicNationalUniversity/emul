#include <ESP8266WiFi.h>
#include <ESP8266WebServer.h>

const int RED = D5;
const int GREEN = D7;
const int BLUE = D6;

const char PAGE[] PROGMEM = R"(<!DOCTYPE html>
<html>
<head>
<meta name="viewport" content="width=device-width">
<title>Colour remote</title>
<style>
body { font-family: sans-serif; max-width: 20rem; margin: 1rem auto; }
input { width: 100%; }
</style>
</head>
<body>
<h1>Colour remote</h1>
<label>Red <input type="range" id="r" max="255" value="0"></label>
<label>Green <input type="range" id="g" max="255" value="0"></label>
<label>Blue <input type="range" id="b" max="255" value="0"></label>
<p id="reply">Move a slider</p>
<script>
const value = id => document.getElementById(id).value;
const send = async () => {
  const answer = await fetch(`/set?r=${value("r")}&g=${value("g")}&b=${value("b")}`);
  document.getElementById("reply").textContent = await answer.text();
};
document.querySelectorAll("input").forEach(slider => slider.onchange = send);
</script>
</body>
</html>)";

ESP8266WebServer server(80);

int level(const char *name) {
  return constrain(server.arg(name).toInt(), 0, 255);
}

void setColour() {
  int r = level("r"), g = level("g"), b = level("b");
  analogWrite(RED, r);
  analogWrite(GREEN, g);
  analogWrite(BLUE, b);
  char text[40];
  snprintf(text, sizeof(text), "Red %d, green %d, blue %d", r, g, b);
  Serial.println(text);
  server.send(200, "text/plain", text);
}

void setup() {
  Serial.begin(115200);
  Serial.println();
  for (int pin : {RED, GREEN, BLUE}) pinMode(pin, OUTPUT);
  WiFi.mode(WIFI_STA);
  WiFi.begin("emul");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  Serial.printf("Open http://%s\n", WiFi.localIP().toString().c_str());
  server.on("/", [] { server.send_P(200, "text/html", PAGE); });
  server.on("/set", setColour);
  server.begin();
}

void loop() {
  server.handleClient();
}
