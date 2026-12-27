const unsigned long BAUD = 115200;

void setup() {
  Serial.begin(BAUD);
  Serial.println();
  Serial.println("ESP-01 is running");
  Serial.print("Flash, bytes: ");
  Serial.println(ESP.getFlashChipRealSize());
}

void loop() {
  static int seconds = 0;
  delay(1000);
  seconds++;
  Serial.print("Seconds: ");
  Serial.println(seconds);
}
