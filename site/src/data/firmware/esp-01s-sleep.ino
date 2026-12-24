const int BLUE_LED = 2;
const int AWAKE_MS = 3000;

void setup() {
  digitalWrite(BLUE_LED, LOW);
  pinMode(BLUE_LED, OUTPUT);
  delay(AWAKE_MS);
  digitalWrite(BLUE_LED, HIGH);
  ESP.deepSleep(0);
}

void loop() {
}
