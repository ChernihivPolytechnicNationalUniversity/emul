const int LAMP = D4;

bool lit = false;

void setup() {
  Serial.begin(115200);
  Serial.println();
  pinMode(LAMP, OUTPUT);
}

void loop() {
  lit = !lit;
  digitalWrite(LAMP, lit ? HIGH : LOW);
  Serial.printf("D2=%d D3=%d D4=%d D8=%d, lamp on GPIO%d is %s\n", D2, D3, D4, D8, LAMP, lit ? "on" : "off");
  delay(1000);
}
