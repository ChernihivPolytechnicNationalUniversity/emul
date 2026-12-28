import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { ESP8266EX, ESP8266EX_1MB } from "@/mcu/esp8266/chip"
import { flashImageOf } from "@/mcu/esp8266/image"
import { esp8266Examples } from "@/schematic/examples/esp8266"
import { nodemcuWebLamp } from "@/schematic/examples/nodemcu-web-lamp"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { inspectorAfterBoot } from "../lib/esp8266"
import { FIRMWARE } from "../lib/firmware"

function run(id: string) {
  const example = esp8266Examples.find((e) => e.id === id)!
  const doc = example.build(GRID)
  const { ref } = example.projects![0]!
  const find = (name: string) => doc.objects.find((o) => o.props?.ref === name)!
  const firmware = path.resolve(import.meta.dirname, `../../firmware/prebuilt/${id}.${ref}.elf`)
  const board = find(ref)
  board.props = { ...board.props, firmware: `${id}.elf`, firmwareData: readFileSync(firmware).toString("base64") }
  doc.parts[partKey(board.id, "USB")] = { on: true }
  const loop = new SimLoop()
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  loop.advance(0)
  let clock = 0
  const until = (seconds: number) => {
    while (clock < seconds * 1000) loop.advance((clock += 20))
  }
  const port = `${board.id}:VCP-RX`
  loop.setPortLines(port, { open: true, dtr: false, rts: false })
  return { doc, loop, until, find, mcu: () => loop.snapshot()!.mcus[board.id]!, text: () => loop.snapshot()!.ports[port]!.text }
}

describe("esp8266 flash image", () => {
  it("OTA writes the selected flash profile to both ELF headers and preserves a supplied BIN", () => {
    const elf = readFileSync(path.resolve(import.meta.dirname, "../../firmware/prebuilt/esp-clock.DD1.elf"))
    for (const { flash } of [ESP8266EX_1MB, ESP8266EX]) {
      const bin = flashImageOf(elf, flash.header)
      for (const start of [0, 0x1000]) expect.soft([...bin.subarray(start + 2, start + 4)], `${flash.id} ${start}`).toEqual(flash.header.slice(2))
      expect(Buffer.from(flashImageOf(bin)).equals(Buffer.from(bin)), `${flash.id}`).toBe(true)
    }
  })
})

describe("the ESP8266 examples run as their descriptions say", () => {
  it.each([nodemcuWebLamp, ...esp8266Examples])("$id has no inspector warnings after five seconds", ({ id, projects }) => {
    const elf = readFileSync(path.join(FIRMWARE, "prebuilt", `${id}.${projects![0].ref}.elf`))
    expect(inspectorAfterBoot(elf, id === "esp-clock" ? ESP8266EX_1MB : ESP8266EX)).toEqual([])
  })

  it("the distance meter reads its sensor's metre without hurting D5", () => {
    const b = run("esp-distance")
    b.until(1.2)
    expect(b.loop.snapshot()!.damage).toEqual({})
    const [, cm] = b.text().match(/Distance: ([\d.]+) cm/)!
    expect(Number(cm)).toBeGreaterThan(98)
    expect(Number(cm)).toBeLessThan(102)
  })

  it("the counter's LEDs show the number it prints", () => {
    const b = run("esp-counter")
    const lit = () => Array.from({ length: 8 }, (_, i) => ((b.loop.snapshot()!.parts[partKey(b.find(`LED${i + 1}`).id, "LED")]?.level ?? 0) > 0.05 ? 1 << i : 0)).reduce((sum, bit) => sum + bit, 0)
    let previous = -1
    for (const seconds of [1.1, 1.9]) {
      b.until(seconds)
      const line = b.text().trim().split(/\r?\n/).at(-1)!
      expect(line, `serial at ${seconds} s`).toMatch(/^\d+$/)
      const count = Number(line)
      expect.soft(count, `progress at ${seconds} s`).toBeGreaterThan(previous)
      expect.soft(lit(), `LEDs at ${seconds} s`).toBe(count)
      previous = count
    }
  })

  it("the ESP-01 clock boots with the display on its boot pins", () => {
    const b = run("esp-clock")
    b.until(1.5)
    expect(b.mcu().faults).toEqual([])
    const screen = b.loop.snapshot()!.digital[b.find("DS1").id]
    expect(screen).toMatchObject({ on: true })
  })

  it("the knob turns the servo without stalling it", () => {
    const b = run("esp-knob")
    b.until(1.2)
    expect(b.text()).toMatch(/Knob 5\d\d, pulse 15\d\d us/)
    const servo = b.doc.objects.find((o) => o.def === "servo-sg90")!
    expect(b.loop.snapshot()!.pinCurrent[pinKey(servo.id, "VCC")]).toBeLessThan(0.1)
  })
})

describe("the boot pins at power-up", () => {
  it.each(esp8266Examples.filter((e) => e.projects?.length).map((e) => e.id))("%s leaves none between levels", (id) => {
    const b = run(id)
    b.until(0.1)
    expect(b.mcu().powered).toBe(true)
    expect(b.mcu().weakBootPins).toBeUndefined()
  })
})

describe("the radar a first visit opens", () => {
  it("sweeps the servo, draws the echoes and lights the ring by distance", () => {
    const b = run("esp-radar")
    const ring = () => (b.loop.snapshot()!.digital[b.doc.objects.find((o) => o.def === "led-ring-12")!.id] as { colors: number[] }).colors
    const horn = () => (b.loop.snapshot()!.digital[b.doc.objects.find((o) => o.def === "servo-sg90")!.id] as { angle: number }).angle
    b.until(1.5)
    const early = horn()
    expect(new Set(ring())).toEqual(new Set([0x00ff00, 0]))
    b.until(2)
    expect(horn() - early).toBeGreaterThan(10)
    const screen = b.loop.snapshot()!.digital[b.find("DS1").id] as { screen: { dots: number[] } }
    expect(screen.screen.dots.filter((level) => level > 0).length).toBeGreaterThan(300)
    expect(b.loop.snapshot()!.damage).toEqual({})
  })
})
