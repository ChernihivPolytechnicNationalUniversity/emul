void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  if (Serial.available() == 0) return;
  const int key = Serial.read();
  if (key == '1' || key == '0') {
    digitalWrite(LED_BUILTIN, key == '1' ? HIGH : LOW);
    Serial.println(key == '1' ? "L on" : "L off");
  } else if (key != '\r' && key != '\n') {
    Serial.println("Send 1 or 0");
  }
}
