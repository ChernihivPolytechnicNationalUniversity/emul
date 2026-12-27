const int LED = 5;

void setup() {
  pinMode(LED, OUTPUT);
  digitalWrite(LED, HIGH);
  delay(2000);
  ESP.deepSleep(4000000);
}

void loop() {
}
