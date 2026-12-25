const byte button = 2;
const byte cue = 7;

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, LOW);
  pinMode(button, INPUT_PULLUP);
  pinMode(cue, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  // Wait for a press and release before starting a trial.
  if (digitalRead(button) == HIGH) return;
  while (digitalRead(button) == LOW) {}
  delay(30);

  const unsigned long waitTime = 500 + micros() % 1500;
  const unsigned long start = millis();
  while (millis() - start < waitTime) {
    if (digitalRead(button) == LOW) {
      Serial.println("Too soon");
      while (digitalRead(button) == LOW) {}
      delay(30);
      return;
    }
  }

  digitalWrite(cue, HIGH);
  const unsigned long lit = millis();
  while (digitalRead(button) == HIGH) {}
  const unsigned long elapsed = millis() - lit;
  digitalWrite(cue, LOW);
  Serial.print(elapsed);
  Serial.println(" ms");
  while (digitalRead(button) == LOW) {}
  delay(30);
}
