#include <ESP8266WiFi.h>
#include <espnow.h>

void heard(uint8_t* mac, uint8_t* data, uint8_t length) {
  char text[40];
  int size = snprintf(text, sizeof(text), "echo %.*s", length, (char*)data);
  Serial.println(text);
  digitalWrite(LED_BUILTIN, !digitalRead(LED_BUILTIN));
  if (!esp_now_is_peer_exist(mac)) esp_now_add_peer(mac, ESP_NOW_ROLE_COMBO, 1, nullptr, 0);
  esp_now_send(mac, (uint8_t*)text, size);
}

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
  esp_now_init();
  esp_now_set_self_role(ESP_NOW_ROLE_COMBO);
  esp_now_register_recv_cb(heard);
}

void loop() {}
