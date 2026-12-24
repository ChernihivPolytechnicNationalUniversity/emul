import { availableParallelism } from "node:os"
import { prepare } from "../src/esp8266.ts"

const REQUIRED = ["ArduinoJson", "ArduinoOTA", "DNSServer", "EEPROM", "ESP8266HTTPClient", "ESP8266HTTPUpdateServer", "ESP8266WebServer", "ESP8266WiFi", "ESP8266httpUpdate", "ESP8266mDNS", "ESPAsyncTCP", "LittleFS", "PainlessMesh", "PubSubClient", "SPI", "Servo", "SimpleFTPServer", "SoftwareSerial", "TaskScheduler", "Ticker", "WebSockets", "Wire"]

const { libraries, skipped } = await prepare(availableParallelism())
console.log(`built: ${libraries.map((l) => l.name).join(", ")}`)
for (const s of skipped) console.log(`skipped ${s.name}: ${/error: .*/.exec(s.log)?.[0] ?? s.log.slice(0, 300)}`)
const missing = REQUIRED.filter((name) => !libraries.some((l) => l.name === name))
if (missing.length) throw new Error(`not built: ${missing.join(", ")}`)
