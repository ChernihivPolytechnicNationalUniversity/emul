const int BUZZER = D5;

void beep(int ms) {
  digitalWrite(BUZZER, HIGH);
  delay(ms);
  digitalWrite(BUZZER, LOW);
  delay(150);
}

void setup() {
  pinMode(BUZZER, OUTPUT);
  Serial.begin(115200);
  Serial.println();
}

void loop() {
  Serial.println("beep beep beeeep");
  beep(150);
  beep(150);
  beep(700);
  delay(1000);
}
