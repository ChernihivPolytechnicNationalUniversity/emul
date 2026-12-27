const float EXTRA = 1000;
const float TOP = 220;
const float BOTTOM = 100;
const float FULL_SCALE = (EXTRA + TOP + BOTTOM) / BOTTOM;

void setup() {
  Serial.begin(115200);
  Serial.println();
  Serial.printf("Full scale is %.1f V\n", FULL_SCALE);
}

void loop() {
  int code = analogRead(A0);
  float volts = FULL_SCALE * code / 1024;
  Serial.printf("%.1f s: code %d, VIN %.2f V, power from %s\n", millis() / 1000.0, code, volts, volts > 6.6 ? "the jack" : "USB");
  delay(500);
}
