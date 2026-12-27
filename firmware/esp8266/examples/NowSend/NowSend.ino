#include <ESP8266WiFi.h>
#include <espnow.h>

uint8_t everyone[] = {0xff, 0xff, 0xff, 0xff, 0xff, 0xff};
uint8_t nobody[] = {0x5c, 0xcf, 0x7f, 1, 2, 3};
uint8_t friendly[6];
bool found = false;

void sent(uint8_t* mac, uint8_t status) {
  Serial.printf("sent %02x %u\n", mac[5], status);
}
void heard(uint8_t* mac, uint8_t* data, uint8_t length) {
  Serial.printf("heard %.*s\n", length, (char*)data);
  if (found) return;
  memcpy(friendly, mac, 6);
  found = true;
}

void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
  Serial.printf("init %d\n", esp_now_init());
  esp_now_set_self_role(ESP_NOW_ROLE_COMBO);
  esp_now_register_send_cb(sent);
  esp_now_register_recv_cb(heard);
  esp_now_add_peer(everyone, ESP_NOW_ROLE_COMBO, 1, nullptr, 0);
  esp_now_add_peer(nobody, ESP_NOW_ROLE_COMBO, 1, nullptr, 0);
}

void loop() {
  static int n = 0;
  char text[24];
  int length = snprintf(text, sizeof(text), "ping %d", ++n);
  if (found && !esp_now_is_peer_exist(friendly)) esp_now_add_peer(friendly, ESP_NOW_ROLE_COMBO, 1, nullptr, 0);
  esp_now_send(found ? friendly : everyone, (uint8_t*)text, length);
  delay(250);
  if (n % 4 == 0) esp_now_send(nobody, (uint8_t*)text, length);
  delay(250);
}
