void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  pinMode(D13, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  digitalWrite(D13, HIGH);
  delay(1000);
  digitalWrite(LED_BUILTIN, LOW);
  digitalWrite(D13, LOW);
  delay(1000);
}
