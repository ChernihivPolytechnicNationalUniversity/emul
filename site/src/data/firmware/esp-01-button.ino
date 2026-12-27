const int BUTTON = 0;
const int LED = 2;

void setup() {
  digitalWrite(LED, HIGH);
  pinMode(LED, OUTPUT);
  pinMode(BUTTON, INPUT);
}

void loop() {
  bool pressed = digitalRead(BUTTON) == LOW;
  digitalWrite(LED, pressed ? LOW : HIGH);
  delay(10);
}
