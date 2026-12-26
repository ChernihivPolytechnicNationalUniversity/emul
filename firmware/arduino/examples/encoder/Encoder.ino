const int CLOCK_PIN = 2;
const int DATA_PIN = 3;
const int BUTTON_PIN = 4;
const unsigned long BUTTON_SETTLE_MS = 50;

int position = 0;
int lastClock;
int lastButton = HIGH;
unsigned long buttonChangedAt = 0;

void report(const char *direction) {
  Serial.print("Direction: ");
  Serial.print(direction);
  Serial.print(" | Counter: ");
  Serial.println(position);
}

void readShaft() {
  int clock = digitalRead(CLOCK_PIN);
  bool fell = lastClock == HIGH && clock == LOW;
  lastClock = clock;
  if (!fell) return;
  if (digitalRead(DATA_PIN) == HIGH) {
    position++;
    report("CW");
  } else {
    position--;
    report("CCW");
  }
}

void readButton() {
  int button = digitalRead(BUTTON_PIN);
  if (button == lastButton || millis() - buttonChangedAt < BUTTON_SETTLE_MS) return;
  lastButton = button;
  buttonChangedAt = millis();
  if (button == LOW) Serial.println("Button pressed!");
}

void setup() {
  pinMode(CLOCK_PIN, INPUT);
  pinMode(DATA_PIN, INPUT);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  Serial.begin(9600);
  lastClock = digitalRead(CLOCK_PIN);
}

void loop() {
  readShaft();
  readButton();
}
