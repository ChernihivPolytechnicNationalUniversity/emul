#include <SPI.h>

const int FIRST_CS = D1;
const int SECOND_CS = D2;

void command(int cs, uint8_t code) {
  digitalWrite(cs, LOW);
  SPI.transfer(code);
  digitalWrite(cs, HIGH);
}

void open(int cs, uint8_t code, uint32_t address) {
  digitalWrite(cs, LOW);
  SPI.transfer(code);
  SPI.transfer(address >> 16);
  SPI.transfer(address >> 8);
  SPI.transfer(address);
}

void waitReady(int cs) {
  digitalWrite(cs, LOW);
  SPI.transfer(0x05);
  while (SPI.transfer(0) & 1) yield();
  digitalWrite(cs, HIGH);
}

void erase(int cs) {
  command(cs, 0x06);
  open(cs, 0x20, 0);
  digitalWrite(cs, HIGH);
  waitReady(cs);
}

void write(int cs, const char *text) {
  command(cs, 0x06);
  open(cs, 0x02, 0);
  do SPI.transfer(*text);
  while (*text++);
  digitalWrite(cs, HIGH);
  waitReady(cs);
}

void read(int cs, char *text, int size) {
  open(cs, 0x03, 0);
  for (int i = 0; i < size; i++) text[i] = SPI.transfer(0);
  digitalWrite(cs, HIGH);
}

void tell(const char *name, int cs) {
  digitalWrite(cs, LOW);
  SPI.transfer(0x9F);
  uint8_t maker = SPI.transfer(0);
  uint8_t type = SPI.transfer(0);
  uint8_t size = SPI.transfer(0);
  digitalWrite(cs, HIGH);
  Serial.printf("%s: %02X %02X %02X, %u MB\n", name, maker, type, size, (1u << size) >> 20);
}

void setup() {
  Serial.begin(115200);
  Serial.println();
  for (int cs : {FIRST_CS, SECOND_CS}) {
    pinMode(cs, OUTPUT);
    digitalWrite(cs, HIGH);
  }
  SPI.begin();
  SPI.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE0));
  delay(5);
  tell("First", FIRST_CS);
  tell("Second", SECOND_CS);

  char text[16];
  erase(FIRST_CS);
  erase(SECOND_CS);
  write(FIRST_CS, "Hello, flash!");
  read(FIRST_CS, text, sizeof text);
  write(SECOND_CS, text);
  read(SECOND_CS, text, sizeof text);
  text[15] = 0;
  Serial.printf("The second now holds: %s\n", text);
}

void loop() {}
