/** @module-tag slow */
/** The build service's ESP8266 path (backend/worker/src/esp8266.ts) with the real SDK, and its programs on the core. */
import { existsSync } from "node:fs"
import { join } from "node:path"
import { beforeAll, describe, expect, it } from "vitest"
import { ESP8266EX, ESP8266EX_1MB } from "@/mcu/esp8266/chip"
import { buildOptions } from "@/project/board-build"
import { template } from "@/project/template"
import { getDef } from "@/schematic/registry"
import { Esp8266Core } from "@/sim/esp8266-core"
import { buildEsp8266 } from "../../backend/worker/src/esp8266"
import { inspectorAfterBoot, onAir } from "../lib/esp8266"
import { at, names, sketchSource, start } from "../lib/esp8266-debug"
import { buffer } from "../lib/firmware"

const sketch = (body: string) => [{ path: "Test.ino", content: body }]

describe("ESP8266 build service", () => {
  beforeAll(() => {
    const libraries = join(process.env.ESP8266_ROOT ?? "/opt/esp8266", "built", "libraries.json")
    if (!existsSync(libraries)) throw new Error(`no ${libraries}: copy /opt/esp8266 out of the image \`docker build --target esp8266 -f backend/worker/Dockerfile .\` makes`)
  })

  it("an empty sketch has no inspector warnings after five seconds", async () => {
    const out = await buildEsp8266(sketch("void setup() {}\nvoid loop() {}\n"))
    expect(out.error, out.log).toBeUndefined()
    expect(inspectorAfterBoot(out.elf!)).toEqual([])
  })

  it("reports the sketch's explicit baud detection and inverted TX", async () => {
    const out = await buildEsp8266(sketch(`void setup() {
  Serial.detectBaudrate(100);
  Serial.begin(115200, SERIAL_8N1, SERIAL_FULL, 1, true);
  Serial.println("inverted");
}
void loop() { delay(100); }
`))
    expect(out.error, out.log).toBeUndefined()
    expect(inspectorAfterBoot(out.elf!).map((u) => u.block).sort()).toEqual(["UART baud detection", "UART0 inverted TX at the terminal"])
  })

  it.each([
    { board: "nodemcu-devkit", chip: ESP8266EX, led: 2 },
    { board: "esp-01", chip: ESP8266EX_1MB, led: 1 },
  ])("the starting sketch on $board joins Wi-Fi, blinks and switches its LED from the page", async ({ board, chip, led }) => {
    const out = await buildEsp8266(template("esp8266ex"), buildOptions({ id: "b", def: board, x: 0, y: 0 }, getDef(board)!, "esp8266ex"))
    expect(out.error).toBeUndefined()
    expect(out.log).toContain("# libraries: ESP8266WebServer, ESP8266WiFi;")
    expect(out.log).not.toContain("warning:")

    const { network, cores: [core], serial, run, during } = onAir({ board: { elf: out.elf!, chip } })
    // The ESP-01's LED sits on TXD, which its sketch gives up for it.
    expect(await run(() => (led === 1 ? !!network.boardOf("board")?.ip : serial[0].includes("Open http://")), 10)).toBe(true)
    const flips: number[] = []
    let level = core.mcu.gpio.drive[led]
    await run(() => {
      if (core.mcu.gpio.drive[led] !== level) {
        level = core.mcu.gpio.drive[led]
        flips.push(core.time)
      }
      return flips.length === 3
    }, 2)
    expect(flips).toHaveLength(3)
    expect(flips[2] - flips[1]).toBeCloseTo(0.5, 1)

    const page = await during(network.browse("computer-1", { method: "GET", url: `http://${network.boardOf("board")!.ip}/on` }))
    expect(new TextDecoder().decode(page.body)).toContain("The LED is on")
    expect(core.mcu.gpio.drive[led]).toBe("low")
  })

  it("links the Wi-Fi library as an archive, so an unused WPS does not cost the sketch 4 KB of heap", async () => {
    const linked = async (call: string) => {
      const out = await buildEsp8266(sketch(`#include <ESP8266WiFi.h>\nvoid setup() { ${call}; }\nvoid loop() {}\n`))
      expect(out.error).toBeUndefined()
      return out.elf!.includes("disable_extra4k_at_link_time")
    }
    expect(await linked('WiFi.begin("emul")')).toBe(false)
    expect(await linked("WiFi.beginWPSConfig()")).toBe(true)
  })

  it("puts a compile error on the sketch's own line", async () => {
    const out = await buildEsp8266(sketch("void setup() {\n  nothing();\n}\nvoid loop() {}\n"))
    expect(out).toMatchObject({ ok: false, error: "xtensa-lx106-elf-g++ exited with 1" })
    expect(out.log).toContain("Test.ino:2:3: error: 'nothing' was not declared")
  })

  it("names a library that is not installed", async () => {
    const out = await buildEsp8266(sketch("#include <NoSuchThing.h>\nvoid setup() {}\nvoid loop() {}\n"))
    expect(out.ok).toBe(false)
    expect(out.log).toContain("Test.ino:1:10: fatal error: NoSuchThing.h: No such file")
  })

  it("takes the project's own sources and headers, and a library only one of them includes", async () => {
    const out = await buildEsp8266([
      ...sketch('#include "lib/lamp.h"\nvoid setup() { lamp(); }\nvoid loop() {}\n'),
      { path: "lib/lamp.h", content: "void lamp();\n" },
      { path: "lib/lamp.cpp", content: '#include "lamp.h"\n#include <Ticker.h>\nTicker t;\nvoid lamp() { t.attach(1, [] {}); }\n' },
    ])
    expect(out.error).toBeUndefined()
    expect(out.log).toContain("# libraries: Ticker;")
  })

  it("a sketch too large for the chip fails with the linker's words", async () => {
    const out = await buildEsp8266(sketch("char big[90000];\nvoid setup() { big[millis() % 90000] = 1; Serial.println(big[3]); }\nvoid loop() {}\n"))
    expect(out.ok).toBe(false)
    expect(out.log).toMatch(/dram0_0_seg|will not fit/)
  })

  it.each(["ADC_VCC", "ADC_TOUT"])("distinguishes supply and external ADC reads in %s mode", async (mode) => {
    const sample = mode === "ADC_VCC" ? "ESP.getVcc()" : "analogRead(A0)"
    const out = await buildEsp8266(sketch(`ADC_MODE(${mode});
void setup() { Serial.begin(115200); }
void loop() { Serial.println(${sample}); delay(100); }
`))
    expect(out.error, out.log).toBeUndefined()
    const core = new Esp8266Core(ESP8266EX)
    core.load(buffer(out.elf!), "firmware.elf")
    const m = core.mcu
    m.gpio.wired = 1 << 15
    m.gpio.setExternal(15, false)
    m.analogVolts = 0.5
    m.uarts[0].onByte = (b) => void (m.serial += String.fromCharCode(b))
    expect(m.runUntil(0.7), m.cpu.halted?.message).toBe(true)
    expect(m.serial).toMatch(/^\d+\r?$/m)
    expect(core.status().unmodelled.some((u) => u.block === "ADC_VCC supply measurement")).toBe(mode === "ADC_VCC")
  })

  it("shows and sets what a sketch built at -O0 keeps in memory", async () => {
    const out = await buildEsp8266([{ path: "Debug.ino", content: sketchSource("Debug") }], { opt: "-O0" })
    expect(out.error, out.log).toBeUndefined()
    const d = start(buffer(out.elf!), [at("int scaled = product * scale")])
    d.run()
    d.resume()
    const v = d.view()
    expect(names(v.frames).slice(0, 3)).toEqual(["area", "sum", "loop"])
    expect(["product", "scale", "p.x + p.y"].map((name) => v.value(name))).toEqual(["16", "1", "8"])
    expect(["i", "count"].map((name) => v.value(name, 1))).toEqual(["1", "3"])
    expect(v.set("product", "100")).toEqual([])
    expect(v.set("scale", "7")).toEqual([])
    d.step({ kind: "over" })
    expect(d.view().value("scaled")).toBe("700")
  })
})
