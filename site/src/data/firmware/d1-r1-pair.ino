#include <ESP8266WiFi.h>
#include <WiFiUdp.h>

const int BUTTON = D3;
const int LAMP = D4;
const int PORT = 4210;

WiFiUDP udp;
bool last = false;
unsigned long sent = 0;

void setup() {
  Serial.begin(115200);
  Serial.println();
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(LAMP, OUTPUT);
  WiFi.mode(WIFI_STA);
  WiFi.begin("emul");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  Serial.printf("My address is %s\n", WiFi.localIP().toString().c_str());
  udp.begin(PORT);
}

void loop() {
  bool pressed = digitalRead(BUTTON) == LOW;
  if (pressed != last || millis() - sent > 500) {
    last = pressed;
    sent = millis();
    udp.beginPacket(WiFi.broadcastIP(), PORT);
    udp.write(pressed ? '1' : '0');
    udp.endPacket();
  }
  if (udp.parsePacket() > 0 && udp.remoteIP() != WiFi.localIP()) {
    bool lit = udp.read() == '1';
    if (lit != digitalRead(LAMP)) Serial.printf("%s says %s\n", udp.remoteIP().toString().c_str(), lit ? "pressed" : "released");
    digitalWrite(LAMP, lit);
  }
  delay(10);
}
