const uint32_t MARK = 0xD1A1;
const uint64_t SLEEP_US = 2000000;

struct {
  uint32_t mark;
  uint32_t wakes;
} memory;

void setup() {
  Serial.begin(115200);
  Serial.println();
  ESP.rtcUserMemoryRead(0, (uint32_t *)&memory, sizeof memory);
  if (memory.mark != MARK) memory = {MARK, 0};
  memory.wakes++;
  ESP.rtcUserMemoryWrite(0, (uint32_t *)&memory, sizeof memory);

  Serial.printf("Start %u: %s\n", memory.wakes, ESP.getResetReason().c_str());
  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, LOW);
  delay(500);
  Serial.println("Going to sleep");
  Serial.flush();
  ESP.deepSleep(SLEEP_US);
}

void loop() {}
