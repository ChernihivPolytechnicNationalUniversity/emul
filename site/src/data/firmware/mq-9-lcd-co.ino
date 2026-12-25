// MQ-9: turns the voltage on A0 into a concentration of carbon monoxide.
// The LCD has an I2C backpack: SDA goes to A4, SCL to A5.

#include <Wire.h>

const float LOAD = 4700;        // the load resistor, ohms
const float CLEAN_AIR = 27000;  // R0: the sensor in clean air, ohms

// Two points of the datasheet chart for carbon monoxide.
const float PPM_1 = 200, RATIO_1 = 0.1684;  // concentration, Rs / R0
const float PPM_2 = 500, RATIO_2 = 0.1102;

void setup() {
  startLcd();
}

void loop() {
  int adc = analogRead(A0);
  float volts = adc * 5.0 / 1023;
  float ppm = toPpm(sensorOhms(adc) / CLEAN_AIR);

  String text = String(ppm, 0);
  if (ppm < 10) text = "<10";       // outside this range the reading means little
  if (ppm > 1000) text = ">1000";

  showLine(0, "MQ-9 CO");
  showLine(1, String(volts, 2) + " V " + text + " ppm");
  delay(300);
}

// The sensor and the load divide the supply, so the ADC number gives the sensor's resistance.
float sensorOhms(int adc) {
  adc = constrain(adc, 1, 1022);
  return LOAD * (1023.0 / adc - 1);
}

// The chart is a straight line on two logarithmic axes: a power law between the two points.
float toPpm(float ratio) {
  float slope = log(PPM_2 / PPM_1) / log(RATIO_2 / RATIO_1);
  return PPM_1 * pow(ratio / RATIO_1, slope);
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
