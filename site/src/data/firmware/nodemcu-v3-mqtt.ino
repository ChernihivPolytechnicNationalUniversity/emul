#include <ESP8266WiFi.h>
#include <PubSubClient.h>

const int LAMP = D5;
const char* BROKER = "192.168.1.1";

WiFiClient network;
PubSubClient mqtt(network);
unsigned long lastCount = 0;
unsigned int count = 0;

void onMessage(char* topic, byte* payload, unsigned int length) {
  bool on = length == 2 && memcmp(payload, "on", 2) == 0;
  digitalWrite(LAMP, on ? HIGH : LOW);
  Serial.printf("%s: lamp %s\n", topic, on ? "on" : "off");
  mqtt.publish("v3/lamp/state", on ? "on" : "off");
}

void connectBroker() {
  if (mqtt.connect("nodemcu-v3")) {
    Serial.println("Broker connected");
    mqtt.subscribe("v3/lamp/set");
  } else {
    Serial.printf("Broker error %d\n", mqtt.state());
    delay(2000);
  }
}

void setup() {
  pinMode(LAMP, OUTPUT);
  Serial.begin(115200);
  Serial.println();
  WiFi.mode(WIFI_STA);
  WiFi.begin("emul", "");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  Serial.println(WiFi.localIP());
  mqtt.setServer(BROKER, 1883);
  mqtt.setCallback(onMessage);
}

void loop() {
  if (!mqtt.connected()) connectBroker();
  mqtt.loop();

  if (mqtt.connected() && millis() - lastCount >= 2000) {
    lastCount = millis();
    count++;
    mqtt.publish("v3/count", String(count).c_str());
  }
}
