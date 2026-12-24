#include <EEPROM.h>
#include <SPI.h>
#include <Wire.h>

void setup() {
  Serial.begin(115200);
  EEPROM.begin(64);
  EEPROM.write(3, 0xA5);
  Serial.println(EEPROM.commit() ? "commit ok" : "commit failed");
  EEPROM.end();
  EEPROM.begin(64);
  Serial.println(EEPROM.read(3), HEX);
  SPI.begin();
  SPI.setHwCs(true);
  SPI.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE0));
  Serial.println(SPI.transfer(0x9C), HEX);
  SPI.endTransaction();
  Wire.begin();
  Wire.beginTransmission(0x3C);
  Wire.write(0x55);
  Serial.println(Wire.endTransmission());
  Serial.println(ESP.getFlashChipSize());
  Serial.println(ESP.getCpuFreqMHz());
  Serial.println("done");
}

void loop() {}
