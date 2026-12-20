const byte button = 2;
const byte lamp = A4;

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, LOW);
  pinMode(button, INPUT_PULLUP);
  pinMode(lamp, OUTPUT);
}

void loop() {
  const bool down = digitalRead(button) == LOW;
  digitalWrite(lamp, down ? LOW : HIGH);
}
