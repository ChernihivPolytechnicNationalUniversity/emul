void setup() {
  Serial.begin(115200);
  Serial.printf("\nflash %u of %u\n", ESP.getFlashChipSize(), ESP.getFlashChipRealSize());
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, LOW);
  delay(100);
  digitalWrite(LED_BUILTIN, HIGH);
  delay(100);
}
