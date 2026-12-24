const int LONGEST = 255;

int level = 0;
int change = 5;

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  analogWrite(LED_BUILTIN, LONGEST - level);
  level += change;
  if (level == 0 || level == LONGEST) change = -change;
  delay(20);
}
