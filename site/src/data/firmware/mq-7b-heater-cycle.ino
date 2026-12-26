// MQ-7B: heats the sensor in the cycle the datasheet asks for and measures carbon monoxide.
// The LCD has an I2C backpack: SDA goes to A4, SCL to A5.
// A2 drives the gate of the MOSFET that switches the heater.

#include <Wire.h>

const float LOAD = 4700;        // the load resistor, ohms
const float CLEAN_AIR = 29900;  // R0: the sensor in clean air, ohms

// Two points of the datasheet chart for carbon monoxide.
const float PPM_1 = 10, RATIO_1 = 0.25;    // concentration, Rs / R0
const float PPM_2 = 100, RATIO_2 = 0.065;

const int CLEAN_SECONDS = 60;     // 5 V: burns old gas off the sensor
const int MEASURE_SECONDS = 90;   // 1.5 V: only now the sensor answers to carbon monoxide

volatile byte heaterPercent = 100;   // share of the time the heater is on
String result = "wait";

void setup() {
  pinMode(A2, OUTPUT);
  // Timer 2 calls the interrupt below 10 000 times a second.
  TCCR2A = _BV(WGM21);
  TCCR2B = _BV(CS21);
  OCR2A = 199;
  TIMSK2 = _BV(OCIE2A);
  startLcd();
}

void loop() {
  int second = millis() / 1000 % (CLEAN_SECONDS + MEASURE_SECONDS);

  if (second < CLEAN_SECONDS) {
    heaterPercent = 100;
    showLine(0, "Clean 5V " + String(CLEAN_SECONDS - second) + "s");
  } else {
    heaterPercent = 9;             // 9 % of the time at 5 V heats like a steady 1.5 V
    showLine(0, "Measure 1.5V " + String(CLEAN_SECONDS + MEASURE_SECONDS - second) + "s");
  }

  if (second >= CLEAN_SECONDS + 20) {   // the sensor needs time to cool first
    float ppm = toPpm(sensorOhms(analogRead(A0)) / CLEAN_AIR);
    result = String(ppm, 0) + " ppm";
  }
  showLine(1, "CO " + result);
  delay(300);
}

// Switches the heater: 100 steps make one period, so the heater gets 100 pulses a second.
ISR(TIMER2_COMPA_vect) {
  static byte step = 0;
  digitalWrite(A2, step < heaterPercent ? HIGH : LOW);
  if (++step == 100) step = 0;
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
