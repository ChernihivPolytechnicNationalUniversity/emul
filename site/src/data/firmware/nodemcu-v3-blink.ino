unsigned long interval = 500;
unsigned long lastToggle = 0;
bool lit = false;

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, HIGH);
  Serial.begin(115200);
  Serial.println();
  Serial.println("Type a time in ms, 50 to 5000");
}

void loop() {
  unsigned long now = millis();
  if (now - lastToggle >= interval) {
    lastToggle = now;
    lit = !lit;
    digitalWrite(LED_BUILTIN, lit ? LOW : HIGH);
  }

  if (Serial.available()) {
    String line = Serial.readStringUntil('\n');
    line.trim();
    long wanted = line.toInt();
    if (wanted >= 50 && wanted <= 5000) {
      interval = wanted;
      Serial.printf("Now %lu ms\n", interval);
    } else {
      Serial.printf("\"%s\" is not 50 to 5000\n", line.c_str());
    }
  }
}
