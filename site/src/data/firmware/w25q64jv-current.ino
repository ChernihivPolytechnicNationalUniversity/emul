#include <SPI.h>

const int FLASH_CS = D1;

void command(uint8_t code) {
  digitalWrite(FLASH_CS, LOW);
  SPI.transfer(code);
  digitalWrite(FLASH_CS, HIGH);
}

void setup() {
  Serial.begin(115200);
  Serial.println();
  pinMode(FLASH_CS, OUTPUT);
  digitalWrite(FLASH_CS, HIGH);
  SPI.begin();
  SPI.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE0));
}

void loop() {
  Serial.println("Waiting");
  delay(2000);

  Serial.println("Asleep");
  command(0xB9);
  delay(2000);
  command(0xAB);
  delay(1);

  Serial.println("Erasing everything");
  command(0x06);
  command(0xC7);
  delay(2000);
  command(0x66);
  command(0x99);
  delay(1);
}
