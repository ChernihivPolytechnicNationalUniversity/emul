const int LED = 5;
const int DUTY = 64;

void setup() {
  pinMode(LED, OUTPUT);
  analogWriteFreq(1000);
  analogWriteRange(256);
  analogWrite(LED, DUTY);
}

void loop() {
}
