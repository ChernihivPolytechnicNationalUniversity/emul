const int BLUE_LED = 1;
const int ON_MS = 1000;
const int OFF_MS = 500;

void setup() {
  pinMode(BLUE_LED, OUTPUT);
}

void loop() {
  digitalWrite(BLUE_LED, LOW);
  delay(ON_MS);
  digitalWrite(BLUE_LED, HIGH);
  delay(OFF_MS);
}
