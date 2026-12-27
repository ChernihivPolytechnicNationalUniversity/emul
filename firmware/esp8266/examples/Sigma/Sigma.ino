#include <sigma_delta.h>

const uint8_t OUT = 5;
const uint8_t FAST = 4;
const uint8_t DUTIES[] = {64, 128, 200, 1, 255, 0};

void setup() {
  Serial.begin(115200);
  Serial.printf("\nfreq %u\n", sigmaDeltaSetup(0, 1220));
  sigmaDeltaAttachPin(OUT);
  for (uint8_t duty : DUTIES) {
    sigmaDeltaWrite(0, duty);
    Serial.printf("duty %u\n", sigmaDeltaRead());
    Serial.flush();
    delay(20);
  }
  sigmaDeltaDetachPin(OUT);
  digitalWrite(OUT, HIGH);
  Serial.println("detached");
  Serial.flush();
  delay(50);
  sigmaDeltaSetup(0, 312500);
  sigmaDeltaWrite(0, 64);
  sigmaDeltaAttachPin(FAST);
  Serial.println("fast");
}

void loop() {
  delay(100);
}
