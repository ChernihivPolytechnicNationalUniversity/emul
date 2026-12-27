#include <ESP8266WiFi.h>

WiFiClient control;

String told() {
  String line;
  do line = control.readStringUntil('\n');
  while (line.length() > 3 && line[3] == '-');
  return line;
}
String say(const String &text) {
  control.print(text + "\r\n");
  return told();
}

void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  WiFi.begin("emul", "");
  while (WiFi.status() != WL_CONNECTED) delay(50);
  Serial.print("address ");
  Serial.println(WiFi.localIP());
  control.connect("computer-1.lan", 21);
  told();
  say("USER board");
  say("PASS board");
  say("TYPE I");
  String mode = say("PASV");
  int n[6];
  sscanf(mode.c_str() + mode.indexOf('(') + 1, "%d,%d,%d,%d,%d,%d", n, n + 1, n + 2, n + 3, n + 4, n + 5);
  WiFiClient data;
  data.connect(IPAddress(n[0], n[1], n[2], n[3]), n[4] * 256 + n[5]);
  say("STOR log.csv");
  data.print("time,value\n1,21.5\n");
  data.stop();
  Serial.println(told());
}

void loop() {}
