// Gravity MQ-9B board: one reading, two answers. The sensor cannot tell which gas it is.
// The LCD has an I2C backpack: SDA goes to A4, SCL to A5.

#include <Wire.h>

const float LOAD = 5000;        // the trimmer on the board, ohms
const float CLEAN_AIR = 29900;  // R0: the sensor in clean air, ohms

void setup() {
  startLcd();
}

void loop() {
  float ratio = sensorOhms(analogRead(A0)) / CLEAN_AIR;

  // Each gas has its own line on the datasheet chart, given here by two of its points.
  float monoxide = toPpm(ratio, 10, 0.25, 100, 0.065);
  float methane = toPpm(ratio, 1000, 0.11, 10000, 0.047);

  showLine(0, "CO?  " + String(monoxide, 0) + " ppm");
  showLine(1, "CH4? " + String(methane, 0) + " ppm");
  delay(300);
}

// The sensor and the load divide the supply, so the ADC number gives the sensor's resistance.
float sensorOhms(int adc) {
  adc = constrain(adc, 1, 1022);
  return LOAD * (1023.0 / adc - 1);
}

// The chart is a straight line on two logarithmic axes: a power law between the two points.
float toPpm(float ratio, float ppm1, float ratio1, float ppm2, float ratio2) {
  float slope = log(ppm2 / ppm1) / log(ratio2 / ratio1);
  return ppm1 * pow(ratio / ratio1, slope);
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
