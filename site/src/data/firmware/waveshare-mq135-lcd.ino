// Waveshare MQ135 board: shows the voltage on AOUT and the state of the digital output DOUT.
// The LCD has an I2C backpack: SDA goes to A4, SCL to A5.
// AOUT goes to A0, DOUT to A1.

#include <Wire.h>

void setup() {
  pinMode(A1, INPUT);
  startLcd();
}

void loop() {
  float volts = analogRead(A0) * 5.0 / 1023;
  bool gas = digitalRead(A1) == LOW;   // the comparator pulls DOUT low when there is gas

  showLine(0, "Toluene, MQ135");
  showLine(1, String(volts, 2) + " V  " + (gas ? "DO LOW!" : "DO high"));
  delay(300);
}

// ---- 1602 LCD on an I2C backpack ----
// The backpack passes one byte to the display: the upper four bits are data,
// then backlight (8), enable (4) and register select (1: a character, 0: a command).

const byte LCD_ADDRESS = 0x27;

void startLcd() {
  Wire.begin();
  delay(50);
  for (int i = 0; i < 3; i++) {   // the start sequence of the HD44780 controller
    lcdHalf(3, 0);
    delay(5);
  }
  lcdHalf(2, 0);                  // from here on, four data lines
  lcdSend(0x28, 0);               // two lines
  lcdSend(0x0C, 0);               // display on, no cursor
  lcdSend(0x01, 0);               // clear
  delay(2);
  lcdSend(0x06, 0);               // write from left to right
}

void showLine(int row, String text) {
  lcdSend(row == 0 ? 0x80 : 0xC0, 0);
  for (int i = 0; i < 16; i++) {
    lcdSend(i < (int)text.length() ? text[i] : ' ', 1);
  }
}

void lcdSend(byte value, byte isCharacter) {
  lcdHalf(value >> 4, isCharacter);
  lcdHalf(value & 15, isCharacter);
}

void lcdHalf(byte half, byte isCharacter) {
  byte out = half << 4 | 8 | isCharacter;
  lcdWrite(out | 4);              // the display reads when enable falls
  lcdWrite(out);
  delayMicroseconds(50);
}

void lcdWrite(byte out) {
  Wire.beginTransmission(LCD_ADDRESS);
  Wire.write(out);
  Wire.endTransmission();
}
