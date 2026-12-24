const int BLUE_LED = 2;
int blinks = 0;

void setup() {
  digitalWrite(BLUE_LED, HIGH);
  pinMode(BLUE_LED, OUTPUT);
  Serial.begin(115200);
  Serial.println();
  Serial.println("ESP-01S is ready");
}

void loop() {
  digitalWrite(BLUE_LED, LOW);
  blinks++;
  Serial.printf("Blink %d at %lu ms\n", blinks, millis());
  delay(500);
  digitalWrite(BLUE_LED, HIGH);
  delay(500);
}
