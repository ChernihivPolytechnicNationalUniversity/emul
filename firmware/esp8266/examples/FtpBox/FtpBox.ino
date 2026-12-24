#include <ESP8266WiFi.h>
#include <LittleFS.h>
#include <SimpleFTPServer.h>

FtpServer ftp;

void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  WiFi.begin("emul", "");
  while (WiFi.status() != WL_CONNECTED) delay(50);
  Serial.print("address ");
  Serial.println(WiFi.localIP());
  LittleFS.begin();
  File f = LittleFS.open("/hello.txt", "w");
  f.print("hello from the board");
  f.close();
  ftp.begin("esp", "ftp-pass");
}

void loop() {
  ftp.handleFTP();
}
