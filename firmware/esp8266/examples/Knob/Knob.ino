#include <Servo.h>

const int SERVO = D2;
const int FULL_SCALE = 1024;
const int SHORTEST_US = 1000;
const int LONGEST_US = 2000;

Servo servo;

void setup() {
  Serial.begin(115200);
  Serial.println();
  servo.attach(SERVO, SHORTEST_US, LONGEST_US);
}

void loop() {
  int knob = analogRead(A0);
  int pulse = map(knob, 0, FULL_SCALE, SHORTEST_US, LONGEST_US);
  servo.writeMicroseconds(pulse);
  Serial.printf("Knob %d, pulse %d us\n", knob, pulse);
  delay(100);
}
