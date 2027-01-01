#include <SPI.h>

const int FLASH_CS = D1;
const int SECTOR = 4096;
const int PAGE = 256;

int end = 0;
String line;

void command(uint8_t code) {
  digitalWrite(FLASH_CS, LOW);
  SPI.transfer(code);
  digitalWrite(FLASH_CS, HIGH);
}

void open(uint8_t code, uint32_t address) {
  digitalWrite(FLASH_CS, LOW);
  SPI.transfer(code);
  SPI.transfer(address >> 16);
  SPI.transfer(address >> 8);
  SPI.transfer(address);
}

void close() {
  digitalWrite(FLASH_CS, HIGH);
}

void waitReady() {
  digitalWrite(FLASH_CS, LOW);
  SPI.transfer(0x05);
  while (SPI.transfer(0) & 1) yield();
  close();
}

void show() {
  end = 0;
  open(0x03, 0);
  for (uint8_t c; end < SECTOR && (c = SPI.transfer(0)) != 0xFF; end++) Serial.write(c);
  close();
  Serial.printf("%d of %d bytes used\n", end, SECTOR);
}

void write(const String &text) {
  for (unsigned i = 0; i < text.length() && end < SECTOR;) {
    command(0x06);
    open(0x02, end);
    do {
      SPI.transfer(text[i++]);
      end++;
    } while (i < text.length() && end % PAGE);
    close();
    waitReady();
  }
}

void erase() {
  unsigned long began = millis();
  command(0x06);
  open(0x20, 0);
  close();
  waitReady();
  Serial.printf("Erased in %lu ms\n", millis() - began);
  end = 0;
}

void setup() {
  Serial.begin(115200);
  Serial.println();
  pinMode(FLASH_CS, OUTPUT);
  digitalWrite(FLASH_CS, HIGH);
  SPI.begin();
  SPI.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE0));
  delay(5);
  show();
}

void loop() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c != '\r' && c != '\n') {
      line += c;
      continue;
    }
    if (line == "erase") erase();
    else if (line == "show") show();
    else if (line.length()) {
      write(line + "\n");
      Serial.printf("Saved, %d bytes used\n", end);
    }
    line = "";
  }
}
