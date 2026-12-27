#include <ESP8266HTTPClient.h>
#include <ESP8266WiFi.h>
#include <WiFiClientSecure.h>
#include <time.h>
#include "ca.h"

BearSSL::X509List authority(BENCH_CA);

void ask(const char *how, BearSSL::WiFiClientSecure &net, const char *url, const char *body) {
  HTTPClient http;
  http.begin(net, url);
  int code = body ? http.POST(body) : http.GET();
  char problem[80] = "";
  if (code <= 0) net.getLastSSLError(problem, sizeof problem);
  Serial.printf("%s %d %s\n", how, code, code > 0 ? http.getString().c_str() : problem);
  http.end();
}

void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  WiFi.begin("emul", "");
  while (WiFi.status() != WL_CONNECTED) delay(50);
  Serial.print("address ");
  Serial.println(WiFi.localIP());
  configTime(0, 0, "pool.ntp.org");
  while (time(nullptr) < 1700000000) delay(50);
  {
    BearSSL::WiFiClientSecure net;
    net.setTrustAnchors(&authority);
    ask("checked", net, "https://computer-1.lan/hello.txt", nullptr);
  }
  {
    BearSSL::WiFiClientSecure net;
    net.setInsecure();
    net.setBufferSizes(1024, 1024);
    ask("posted", net, "https://computer-1.lan/data", "t=21.5");
  }
}

void loop() {}
