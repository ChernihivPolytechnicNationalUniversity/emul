const int RED = D7;
const int YELLOW = D6;
const int GREEN = D5;
const int WALK = D4;
const int BUTTON = D3;

struct Step {
  const char *name;
  bool red, yellow, green, walk;
  unsigned long ms;
};

const Step STEPS[] = {
  {"cars go",       false, false, true,  false, 5000},
  {"cars slow",     false, true,  false, false, 2000},
  {"people walk",   true,  false, false, true,  5000},
  {"cars get ready", true,  true,  false, false, 1000},
};

int step = 0;
unsigned long since = 0;
bool asked = false;

void enter(int next) {
  step = next;
  since = millis();
  const Step &s = STEPS[step];
  digitalWrite(RED, s.red);
  digitalWrite(YELLOW, s.yellow);
  digitalWrite(GREEN, s.green);
  digitalWrite(WALK, s.walk);
  Serial.printf("%lu ms: %s\n", since, s.name);
}

void setup() {
  Serial.begin(115200);
  Serial.println();
  for (int pin : {RED, YELLOW, GREEN, WALK}) pinMode(pin, OUTPUT);
  pinMode(BUTTON, INPUT_PULLUP);
  enter(0);
}

void loop() {
  if (digitalRead(BUTTON) == LOW && !asked && step == 0) {
    asked = true;
    Serial.printf("%lu ms: request\n", millis());
  }
  if (millis() - since < STEPS[step].ms) return;
  if (step == 0 && !asked) return;
  if (step == 0) asked = false;
  enter((step + 1) % 4);
}
