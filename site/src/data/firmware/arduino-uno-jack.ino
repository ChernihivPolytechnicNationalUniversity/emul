// 20 kΩ above A0 and 10 kΩ below it divide VIN by three before it reaches A0.
// The USB cable stays plugged in for the whole experiment.
void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  const int sample = analogRead(A0);
  digitalWrite(LED_BUILTIN, sample > 450 ? HIGH : LOW);
  delay(20);
}
