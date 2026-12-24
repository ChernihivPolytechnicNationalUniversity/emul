const int LIGHT_ON_LOW = LED_BUILTIN;
const int LIGHT_ON_HIGH = D5;
const int PINS[] = {D0, D1, D2, D3, D4, D5, D6, D7, D8};

void setup() {
  Serial.begin(115200);
  Serial.println();
  for (int i = 0; i < 9; i++) Serial.printf("D%d is GPIO%d\n", i, PINS[i]);
  pinMode(LIGHT_ON_LOW, OUTPUT);
  pinMode(LIGHT_ON_HIGH, OUTPUT);
}

void loop() {
  digitalWrite(LIGHT_ON_LOW, LOW);
  digitalWrite(LIGHT_ON_HIGH, LOW);
  delay(1000);
  digitalWrite(LIGHT_ON_LOW, HIGH);
  digitalWrite(LIGHT_ON_HIGH, HIGH);
  delay(1000);
}
