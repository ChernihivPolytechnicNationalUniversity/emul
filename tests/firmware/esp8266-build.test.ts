/** @module-tag slow */
import { existsSync } from "node:fs"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { ESP8266EX, ESP8266EX_1MB } from "@/mcu/esp8266/chip"
import { openAir } from "@/net/air"
import { AIR_PROP, OBJECT_PROP } from "@/net/air-props"
import { DEFAULT_NETWORK } from "@/net/doc"
import { Network } from "@/net/network"
import { buildOpt, buildOptions, buildTarget } from "@/project/board-build"
import { mainFile } from "@/project/files"
import { template } from "@/project/template"
import { getDef } from "@/schematic/registry"
import { Esp8266Core } from "@/sim/esp8266-core"
import { buildEsp8266 } from "../../backend/worker/src/esp8266"
import { inspectorAfterBoot } from "../lib/esp8266"

const ready = existsSync(path.join(process.env.ESP8266_ROOT ?? "/opt/esp8266", "built", "libraries.json"))
const closing: (() => void)[] = []
afterEach(() => closing.splice(0).forEach((f) => f()))

const sketch = (body: string) => [{ path: "Test.ino", content: body }]

describe("ESP8266 projects", () => {
  it.each(["nodemcu-devkit", "esp-12e"])("%s is compiled as an Arduino sketch at -Os", (id) => {
    const def = getDef(id)!
    const board = { id: "b", def: id, x: 0, y: 0, props: {} } as never
    expect(buildTarget(def)).toBe("esp8266ex")
    expect(buildOpt(board, "esp8266ex")).toBe("-Os")
    expect(buildOptions(board, def, "esp8266ex")).toEqual({ opt: "-Os" })
    expect(mainFile(template("esp8266ex"))).toBe("Blink.ino")
  })
  it.skipIf(ready)("a server without the toolchain says so", async () => {
    expect(await buildEsp8266(template("esp8266ex"))).toMatchObject({ ok: false, error: expect.stringContaining("not installed") })
  })
})

describe.skipIf(!ready)("ESP8266 build service", () => {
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

    const name = `test-${Math.random()}`
    const line = openAir(name)
    const network = new Network()
    network.send = (m) => line.post(m)
    line.listen((m) => network.take(m))
    network.apply(DEFAULT_NETWORK)
    const core = new Esp8266Core(chip)
    closing.push(() => {
      network.unplugBoards()
      core.dispose()
      line.close()
    })
    core.configure({ [AIR_PROP]: name, [OBJECT_PROP]: "board" })
    core.mcu.gpio.wired = 1 << 15
    const elf = out.elf!
    core.load(elf.buffer.slice(elf.byteOffset, elf.byteOffset + elf.byteLength) as ArrayBuffer, "firmware.elf")
    core.mcu.gpio.setExternal(15, false)
    let serial = ""
    core.mcu.uarts[0].onByte = (b) => void (serial += String.fromCharCode(b))
    const run = async (until: () => boolean, seconds: number) => {
      const end = core.time + seconds
      while (!until() && core.time < end) {
        if (!core.mcu.runUntil(core.time + 0.005)) throw new Error(core.mcu.cpu.halted?.message)
        await new Promise((r) => setImmediate(r))
      }
      return until()
    }
    expect(await run(() => led === 1 ? !!network.boardOf("board")?.ip : serial.includes("Open http://"), 10)).toBe(true)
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

    let done = false
    const page = network.browse("computer-1", { method: "GET", url: `http://${network.boardOf("board")!.ip}/on` }).finally(() => (done = true))
    page.catch(() => {})
    await run(() => done, 20)
    expect(new TextDecoder().decode((await page).body)).toContain("The LED is on")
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
    const elf = out.elf!
    core.load(elf.buffer.slice(elf.byteOffset, elf.byteOffset + elf.byteLength) as ArrayBuffer, "firmware.elf")
    const m = core.mcu
    m.gpio.wired = 1 << 15
    m.gpio.setExternal(15, false)
    if (mode === "ADC_TOUT") m.analogVolts = 0.5
    m.uarts[0].onByte = (b) => void (m.serial += String.fromCharCode(b))
    expect(m.runUntil(0.7), m.cpu.halted?.message).toBe(true)
    expect(m.serial).toMatch(/^\d+\r?$/m)
    expect(core.status().unmodelled.some((u) => u.block === "ADC_VCC supply measurement")).toBe(mode === "ADC_VCC")
  })
})
