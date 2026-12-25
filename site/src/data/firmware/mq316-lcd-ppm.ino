// MQ316: turns the voltage on A0 into a concentration of alcohol.
// The LCD has an I2C backpack: SDA goes to A4, SCL to A5.

#include <Wire.h>

const float LOAD = 4700;        // the load resistor, ohms
const float CLEAN_AIR = 16000;  // R0: the sensor in clean air, ohms

// Two points of the datasheet chart for alcohol.
const float PPM_1 = 10, RATIO_1 = 0.313;  // concentration, Rs / R0
const float PPM_2 = 30, RATIO_2 = 0.223;

void setup() {
  startLcd();
}

void loop() {
  int adc = analogRead(A0);
  float volts = adc * 5.0 / 1023;
  float ppm = toPpm(sensorOhms(adc) / CLEAN_AIR);

  String text = String(ppm, 0);
  if (ppm < 5) text = "<5";       // outside this range the reading means little
  if (ppm > 200) text = ">200";

  showLine(0, "MQ316 ethanol");
  showLine(1, String(volts, 2) + " V " + text + " ppm");
  delay(300);
}

// The load is on the supply side, and this divider runs on 3 V, not on 5 V.
// A0 reads the voltage on the sensor.
float sensorOhms(int adc) {
  float volts = adc * 5.0 / 1023;
  return LOAD * volts / max(3.0 - volts, 0.01);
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
