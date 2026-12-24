const int LED = 5;

void setup() {
  pinMode(LED, OUTPUT);
  Serial.begin(74880);
  Serial.println();
  Serial.println("Sketch is running");
  Serial.println("Reset reason: " + ESP.getResetReason());
}

void loop() {
  digitalWrite(LED, !digitalRead(LED));
  delay(250);
}
