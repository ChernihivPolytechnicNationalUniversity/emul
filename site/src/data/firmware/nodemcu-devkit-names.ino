const int BUTTON = D1;
const int LAMP = D5;

void setup() {
  Serial.begin(115200);
  Serial.println();
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(LAMP, OUTPUT);
}

void loop() {
  int level = digitalRead(BUTTON);
  digitalWrite(LAMP, level == LOW ? HIGH : LOW);
  Serial.printf("button GPIO%d reads %d, lamp GPIO%d\n", BUTTON, level, LAMP);
  delay(200);
}
