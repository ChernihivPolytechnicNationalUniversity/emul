volatile int buttonEdges = 0;

void setup() {
  Serial.begin(115200);
  pinMode(5, INPUT_PULLUP);
  pinMode(4, OUTPUT);
  volatile float f = 1.5f;
  volatile double d = 2.25;
  volatile int32_t n = -1234567;
  volatile uint32_t k = 97;
  volatile uint64_t w = 10000000000ULL;
  Serial.println(f * 3 + 1, 3);
  Serial.println(d / 4 - 1, 4);
  Serial.println(sqrt(d), 4);
  Serial.println(n / 97);
  Serial.println(n % 97);
  Serial.println(4000000000U / k);
  Serial.println(w / 7);
  Serial.println(String("pin ") + digitalRead(5));
  Serial.printf("%05d %x %s %.2f\n", 42, 0xBEEF, "ok", 3.14159);
}

void loop() {
  digitalWrite(4, digitalRead(5));
  delay(1);
}
