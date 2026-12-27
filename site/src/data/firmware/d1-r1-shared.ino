int last = HIGH;
int presses = 0;
unsigned long printed = 0;

void setup() {
  Serial.begin(115200);
  Serial.println();
  pinMode(D15, INPUT_PULLUP);
  delay(10);
}

void loop() {
  int level = digitalRead(D15);
  if (level == LOW && last == HIGH) presses++;
  last = level;
  if (millis() - printed >= 500) {
    printed = millis();
    Serial.printf("D3=%d reads %d, D15=%d reads %d, presses %d\n", D3, digitalRead(D3), D15, digitalRead(D15), presses);
  }
  delay(20);
}
