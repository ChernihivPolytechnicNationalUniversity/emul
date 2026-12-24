const int BUTTON = 0;
const int BLUE_LED = 2;

bool lit = true;
bool wasPressed = false;

void setup() {
  digitalWrite(BLUE_LED, LOW);
  pinMode(BLUE_LED, OUTPUT);
  pinMode(BUTTON, INPUT);
}

void loop() {
  bool pressed = digitalRead(BUTTON) == LOW;
  if (pressed && !wasPressed) {
    lit = !lit;
    digitalWrite(BLUE_LED, lit ? LOW : HIGH);
  }
  wasPressed = pressed;
  delay(20);
}
