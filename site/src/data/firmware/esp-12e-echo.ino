String line;

void setup() {
  Serial.begin(115200);
  Serial.println();
  Serial.println("Type a line and press Enter");
}

void loop() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\r') continue;
    if (c != '\n') {
      line += c;
      continue;
    }
    Serial.printf("You typed \"%s\", %u characters\n", line.c_str(), line.length());
    line = "";
  }
}
