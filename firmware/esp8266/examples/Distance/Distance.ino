const int TRIG = D6;
const int ECHO = D5;
const unsigned long LONGEST_ECHO_US = 30000;
const float CM_PER_US = 0.0343;

void setup() {
  Serial.begin(115200);
  Serial.println();
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);
}

void loop() {
  digitalWrite(TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);

  unsigned long echo = pulseIn(ECHO, HIGH, LONGEST_ECHO_US);
  if (echo) {
    Serial.print("Distance: ");
    Serial.print(echo * CM_PER_US / 2, 1);
    Serial.println(" cm");
  } else {
    Serial.println("Nothing in range");
  }
  delay(500);
}
