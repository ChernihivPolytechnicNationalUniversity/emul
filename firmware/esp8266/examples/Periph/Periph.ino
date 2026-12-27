volatile int edges = 0;

IRAM_ATTR void onEdge() { edges++; }

void setup() {
  Serial.begin(9600);
  pinMode(5, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(5), onEdge, FALLING);
  pinMode(16, OUTPUT);
  digitalWrite(16, LOW);
  analogWriteFreq(1000);
  analogWriteRange(1023);
  analogWrite(4, 256);
  tone(14, 2000);
  Serial.print("ready ");
  Serial.println(analogRead(A0));
}

void loop() {
  static int seen = 0;
  if (edges != seen) {
    seen = edges;
    Serial.print("edges ");
    Serial.println(seen);
  }
  while (Serial.available()) {
    Serial.print("got ");
    Serial.println((char)Serial.read());
  }
}
