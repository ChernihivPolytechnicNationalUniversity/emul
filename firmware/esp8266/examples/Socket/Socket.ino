#include <ESP8266WebServer.h>
#include <ESP8266WiFi.h>
#include <WebSocketsServer.h>

ESP8266WebServer server(80);
WebSocketsServer sockets(81);
unsigned long last = 0;
int count = 0;

const char PAGE[] PROGMEM = R"page(<!doctype html><title>Socket</title>
<p>Count <b id=count>-</b>, LED <b id=led>?</b></p>
<button onclick="socket.send('toggle')">Toggle</button>
<button onclick="location.href='/about'">About</button>
<script>
const socket = new WebSocket('ws://' + location.hostname + ':81/');
socket.onmessage = (e) => {
  const [name, value] = e.data.split(' ');
  document.getElementById(name).textContent = value;
};
</script>)page";

void heard(uint8_t client, WStype_t type, uint8_t* data, size_t length) {
  if (type == WStype_CONNECTED) sockets.sendTXT(client, digitalRead(LED_BUILTIN) ? "led off" : "led on");
  if (type != WStype_TEXT) return;
  if (!strcmp((char*)data, "toggle")) {
    digitalWrite(LED_BUILTIN, !digitalRead(LED_BUILTIN));
    sockets.broadcastTXT(digitalRead(LED_BUILTIN) ? "led off" : "led on");
  } else {
    String size = "size " + String(length);
    sockets.sendTXT(client, size);
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, HIGH);
  WiFi.mode(WIFI_STA);
  WiFi.begin("emul");
  while (WiFi.status() != WL_CONNECTED) delay(50);
  server.on("/", []() { server.send_P(200, "text/html", PAGE); });
  server.on("/about", []() { server.send(200, "text/html", "<h1>About this board</h1>"); });
  server.begin();
  sockets.begin();
  sockets.onEvent(heard);
}

void loop() {
  server.handleClient();
  sockets.loop();
  if (millis() - last > 500) {
    last = millis();
    String text = "count " + String(++count);
    sockets.broadcastTXT(text);
  }
}
