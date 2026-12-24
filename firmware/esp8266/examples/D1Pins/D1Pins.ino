void setup() {
  Serial.begin(115200);
  pinMode(D5, OUTPUT);
  pinMode(D8, INPUT);
  Serial.println("\npins");
}

void loop() {
  digitalWrite(D5, HIGH);
  delay(100);
  digitalWrite(D5, LOW);
  delay(100);
}
