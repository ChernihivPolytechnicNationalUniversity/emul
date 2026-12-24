const float FULL_SCALE_V = 3.2;

void setup() {
  Serial.begin(115200);
  Serial.println();
}

void loop() {
  int code = analogRead(A0);
  float volts = code * FULL_SCALE_V / 1024;
  Serial.printf("code %d, A0 %.2f V\n", code, volts);
  delay(500);
}
