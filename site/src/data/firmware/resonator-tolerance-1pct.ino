unsigned long last;
unsigned ticks;

void setup() {
  pinMode(13, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  if (millis() - last < 500) return;
  last += 500;
  digitalWrite(13, !digitalRead(13));
  if (digitalRead(13)) {
    Serial.print("tick ");
    Serial.println(ticks++);
  }
}
