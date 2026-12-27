#include <ESP8266WiFi.h>
#include <PubSubClient.h>

WiFiClient net;
PubSubClient mqtt(net);
unsigned long last = 0;
int count = 0;

void heard(char* topic, byte* data, unsigned int length) {
  bool on = length == 2 && !memcmp(data, "on", 2);
  digitalWrite(LED_BUILTIN, on ? LOW : HIGH);
  mqtt.publish("lamp/state", on ? "on" : "off", true);
}

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, HIGH);
  WiFi.mode(WIFI_STA);
  WiFi.begin("emul");
  while (WiFi.status() != WL_CONNECTED) delay(50);
  mqtt.setServer("broker.hivemq.com", 1883);
  mqtt.setCallback(heard);
}

void loop() {
  if (!mqtt.connected()) {
    if (mqtt.connect("lamp", "lamp/online", 0, true, "no")) {
      mqtt.publish("lamp/online", "yes", true);
      mqtt.subscribe("lamp/set", 1);
      Serial.println("broker ok");
    } else {
      Serial.print("broker error ");
      Serial.println(mqtt.state());
      delay(500);
      return;
    }
  }
  mqtt.loop();
  if (millis() - last > 1000) {
    last = millis();
    mqtt.publish("lamp/count", String(++count).c_str());
  }
}
