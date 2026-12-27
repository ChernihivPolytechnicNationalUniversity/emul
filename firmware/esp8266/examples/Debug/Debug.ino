struct Point {
  int x;
  int y;
  char name[8];
};

Point where = {3, 4, "start"};
volatile int total = 0;
volatile int hits = 0;
volatile float ratio = 1.5f;

__attribute__((noinline)) int area(const Point &p, int scale) {
  int product = p.x * p.y;
  int scaled = product * scale;
  total += scaled;
  return scaled;
}

__attribute__((noinline)) int sum(int count) {
  int all = 0;
  for (int i = 0; i < count; i++) {
    all += area(where, i);
  }
  return all;
}

IRAM_ATTR void tick() {
  hits++;
}

void setup() {
  Serial.begin(115200);
  Serial.println(ratio);
  timer1_isr_init();
  timer1_attachInterrupt(tick);
  timer1_enable(TIM_DIV16, TIM_EDGE, TIM_LOOP);
  timer1_write(500);
}

void loop() {
  where.x++;
  int got = sum(3);
  Serial.println(got);
  delay(20);
  if (where.x == 7) {
    int *nowhere = nullptr;
    *nowhere = got;
  }
}
