const int LATCH = D5;
const int CLOCK = D6;
const int DATA = D7;

byte count = 0;

void setup() {
  Serial.begin(115200);
  Serial.println();
  pinMode(LATCH, OUTPUT);
  pinMode(CLOCK, OUTPUT);
  pinMode(DATA, OUTPUT);
}

void loop() {
  digitalWrite(LATCH, LOW);
  shiftOut(DATA, CLOCK, MSBFIRST, count);
  digitalWrite(LATCH, HIGH);
  Serial.println(count);
  count++;
  delay(250);
}
