extern "C" {
#include "user_interface.h"
}

void setup() {
  Serial.begin(74880);
  uint32_t step = 0;
  ESP.rtcUserMemoryRead(0, &step, sizeof(step));
  if (ESP.getResetInfoPtr()->reason == REASON_DEFAULT_RST) step = 0;
  Serial.printf("step %u reason %u\n", step, ESP.getResetInfoPtr()->reason);
  Serial.flush();
  uint32_t next = step + 1;
  ESP.rtcUserMemoryWrite(0, &next, sizeof(next));
  if (step == 0) ESP.restart();
  if (step == 1) while (true) {}
  if (step == 2) {
    ESP.wdtDisable();
    while (true) {}
  }
  if (step == 3) *(volatile int *)0 = 1;
  if (step == 4) ESP.deepSleep(200000);
}

void loop() {}
