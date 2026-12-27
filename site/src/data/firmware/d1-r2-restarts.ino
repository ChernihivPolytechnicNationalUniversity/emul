#include <EEPROM.h>

const uint32_t MARK = 0xC0FFEE01;

struct Settings {
  uint32_t mark;
  uint32_t starts;
};

void setup() {
  Serial.begin(115200);
  Serial.println();

  Settings saved;
  EEPROM.begin(sizeof saved);
  EEPROM.get(0, saved);
  if (saved.mark != MARK) {
    Serial.printf("Empty flash reads %08X\n", saved.mark);
    saved = {MARK, 0};
  }
  saved.starts++;
  EEPROM.put(0, saved);
  bool stored = EEPROM.commit();
  Serial.printf("Start number %u, %s\n", saved.starts, stored ? "saved" : "not saved");
}

void loop() {
}
