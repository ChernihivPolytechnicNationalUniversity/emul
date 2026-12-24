const int BUZZER = D2;
const int BEAT = 300;

struct Note {
  const char *name;
  int hertz;
  int beats;
};

const Note SONG[] = {
  {"E7", 2637, 1}, {"E7", 2637, 1}, {"F7", 2794, 1}, {"G7", 3136, 1},
  {"G7", 3136, 1}, {"F7", 2794, 1}, {"E7", 2637, 1}, {"D7", 2349, 1},
  {"C7", 2093, 1}, {"C7", 2093, 1}, {"D7", 2349, 1}, {"E7", 2637, 1},
  {"E7", 2637, 1}, {"D7", 2349, 1}, {"D7", 2349, 2},
};

void setup() {
  Serial.begin(115200);
  Serial.println();
  pinMode(BUZZER, OUTPUT);
}

void loop() {
  for (const Note &note : SONG) {
    int length = note.beats * BEAT;
    Serial.printf("%s %d Hz, %d ms\n", note.name, note.hertz, length);
    tone(BUZZER, note.hertz, length * 9 / 10);
    delay(length);
  }
  delay(2000);
}
