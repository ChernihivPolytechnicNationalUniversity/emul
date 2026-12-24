const int SIGNAL = D1;

int presses = 0;
int before = LOW;

void setup() {
  Serial.begin(115200);
  Serial.println();
  pinMode(SIGNAL, INPUT);
  Serial.println("Waiting for the 5 V signal");
}

void loop() {
  int level = digitalRead(SIGNAL);
  if (level != before) {
    before = level;
    if (level == HIGH) presses++;
    Serial.printf("D1 is %s, presses: %d\n", level == HIGH ? "HIGH" : "LOW", presses);
  }
  delay(20);
}
