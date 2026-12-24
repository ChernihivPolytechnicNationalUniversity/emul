const int BUTTON = D5;
const unsigned long QUIET_MS = 20;

volatile unsigned int falls = 0;
volatile unsigned int presses = 0;
volatile unsigned long lastEdge = 0;

void IRAM_ATTR onEdge() {
  unsigned long now = millis();
  if (digitalRead(BUTTON) == LOW) {
    falls++;
    if (now - lastEdge > QUIET_MS) presses++;
  }
  lastEdge = now;
}

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  Serial.begin(115200);
  Serial.println();
  attachInterrupt(digitalPinToInterrupt(BUTTON), onEdge, CHANGE);
}

void loop() {
  Serial.printf("contact closed %u times, button pressed %u times\n", falls, presses);
  delay(2000);
}
