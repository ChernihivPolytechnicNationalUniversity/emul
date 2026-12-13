/*
 * USB CDC on a WeAct Black Pill F411 the Arduino way: STM32duino's core with "USB support: CDC
 * (generic Serial supersede U(S)ART)", so Serial is the board's own USB. The core brings ST's
 * USB device library and HAL PCD; SystemClock_Config is the core's for the Black Pill
 * (25 MHz HSE, 96 MHz, 48 MHz on PLLQ).
 *
 * While the PC holds DTR, "tick N" every 200 ms and the blue LED (PC13, active low) toggles;
 * bytes from the PC come back upper-cased; "?" answers with the DTR the sketch sees.
 */
unsigned long next = 0;
unsigned long ticks = 0;

void setup() {
  pinMode(PC13, OUTPUT);
  digitalWrite(PC13, HIGH);
  Serial.begin(115200);  // no effect on USB CDC: the PC sets the line coding
}

void loop() {
  while (Serial.available()) {
    int c = Serial.read();
    if (c == '?') {
      Serial.print("dtr ");
      Serial.println(Serial.dtr() ? 1 : 0);
    } else {
      Serial.write(c >= 'a' && c <= 'z' ? c - 32 : c);
    }
  }
  if ((long)(millis() - next) >= 0) {
    next += 200;
    if (Serial) {
      Serial.print("tick ");
      Serial.println(ticks++);
      digitalWrite(PC13, !digitalRead(PC13));
    }
  }
}
