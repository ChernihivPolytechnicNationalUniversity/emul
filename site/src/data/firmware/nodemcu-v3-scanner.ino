#include <Wire.h>

const char* guess(byte address) {
  if (address == 0x3C || address == 0x3D) return "OLED display";
  if (address >= 0x50 && address <= 0x57) return "24C EEPROM";
  return "unknown device";
}

void setup() {
  Serial.begin(115200);
  Serial.println();
  Wire.begin(D2, D1);
}

void loop() {
  int found = 0;
  for (byte address = 0x08; address < 0x78; address++) {
    Wire.beginTransmission(address);
    if (Wire.endTransmission() == 0) {
      Serial.printf("0x%02X answers: %s\n", address, guess(address));
      found++;
    }
  }
  Serial.printf("%d found\n\n", found);
  delay(3000);
}
