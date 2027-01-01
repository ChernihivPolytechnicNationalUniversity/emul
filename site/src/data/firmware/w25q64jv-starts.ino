#include <SPI.h>

const int FLASH_CS = D1;
const uint32_t TALLY = 0x000000;
const int SECTOR = 4096;

void command(uint8_t code) {
  digitalWrite(FLASH_CS, LOW);
  SPI.transfer(code);
  digitalWrite(FLASH_CS, HIGH);
}

void commandAt(uint8_t code, uint32_t address) {
  digitalWrite(FLASH_CS, LOW);
  SPI.transfer(code);
  SPI.transfer(address >> 16);
  SPI.transfer(address >> 8);
  SPI.transfer(address);
}

void waitReady() {
  digitalWrite(FLASH_CS, LOW);
  SPI.transfer(0x05);
  while (SPI.transfer(0) & 1) yield();
  digitalWrite(FLASH_CS, HIGH);
}

int countStarts() {
  int used = 0;
  commandAt(0x03, TALLY);
  while (used < SECTOR && SPI.transfer(0) == 0x00) used++;
  digitalWrite(FLASH_CS, HIGH);
  return used;
}

void markStart(int place) {
  command(0x06);
  commandAt(0x02, TALLY + place);
  SPI.transfer(0x00);
  digitalWrite(FLASH_CS, HIGH);
  waitReady();
}

void setup() {
  Serial.begin(115200);
  Serial.println();
  pinMode(FLASH_CS, OUTPUT);
  digitalWrite(FLASH_CS, HIGH);
  SPI.begin();
  SPI.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE0));
  delay(5);

  digitalWrite(FLASH_CS, LOW);
  SPI.transfer(0x9F);
  uint8_t maker = SPI.transfer(0);
  uint8_t type = SPI.transfer(0);
  uint8_t size = SPI.transfer(0);
  digitalWrite(FLASH_CS, HIGH);
  Serial.printf("Flash ID %02X %02X %02X, %u MB\n", maker, type, size, (1u << size) >> 20);

  int starts = countStarts();
  if (starts == SECTOR) {
    command(0x06);
    commandAt(0x20, TALLY);
    digitalWrite(FLASH_CS, HIGH);
    waitReady();
    starts = 0;
  }
  markStart(starts);
  Serial.printf("Start number %d\n", starts + 1);
}

void loop() {}
