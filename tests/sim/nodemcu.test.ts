import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { runtimeProblems } from "@/components/explorer/problems"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey } from "@/schematic/types"
import type { AddressableSnapshot } from "@/sim/addressable/chain"
import { SimLoop } from "@/sim/loop"

const image = (name: string) => path.resolve(import.meta.dirname, `../../firmware/esp8266/build/${name}.ino.elf`)
const built = ["Blink", "Periph", "Resets"].every((n) => existsSync(image(n)))

function bench(sketch: string | null, more?: (b: ReturnType<typeof builder>, board: ReturnType<ReturnType<typeof builder>["place"]>) => void) {
  const b = builder(GRID)
  const board = b.place("nodemcu-devkit", 0, 0, sketch ? { firmware: `${sketch}.elf`, firmwareData: readFileSync(image(sketch)).toString("base64") } : {})
  b.doc.parts[partKey(board.id, "USB")] = { on: true }
  more?.(b, board)
  const loop = new SimLoop()
  loop.setDoc(b.doc)
  loop.setParts(b.doc.parts)
  loop.setRunning(true)
  loop.advance(0)
  let clock = 0
  const run = (seconds: number) => {
    const end = clock + seconds * 1000
    while (clock < end) {
      clock = Math.min(end, clock + 20)
      loop.advance(clock)
    }
  }
  const port = `${board.id}:VCP-RX`
  const part = (id: string, state: object) => {
    b.doc.parts[partKey(board.id, id)] = state
    loop.setParts({ ...b.doc.parts })
  }
  return { doc: b.doc, loop, run, port, part, text: () => loop.snapshot()!.ports[port]!.text, v: (pin: string) => loop.snapshot()!.pinVoltage[pinKey(board.id, pin)], mcu: () => loop.snapshot()!.mcus[board.id] }
}

describe("NodeMCU DevKit 1.0 power and idle levels", () => {
  it("USB less D1 on Vin, 3.3 V from the NCP1117, boot pins pulled as the schematic has them", () => {
    const b = bench(null)
    b.run(0.1)
    expect(b.v("J1-15")).toBeGreaterThan(4.5)
    expect(b.v("J1-15")).toBeLessThan(4.9)
    expect(b.v("J1-11")).toBeCloseTo(3.3, 1)
    expect(b.v("J1-13")).toBeGreaterThan(3)
    expect(b.v("J2-4")).toBeGreaterThan(3)
    expect(b.v("J2-11")).toBeLessThan(0.1)
  })
})

describe("5 V on a NodeMCU pin", () => {
  it("burns the board and names the pin", () => {
    const b = bench(null, (f, board) => f.wire(board, "J1-15", board, "J2-9"))
    b.run(0.1)
    const [problem] = runtimeProblems(b.doc.objects, { live: true, converged: true, damage: b.loop.snapshot()!.damage, mcu: () => undefined })
    expect(problem!.detail).toMatch(/^Pin D6: voltage \d\.\d+ V exceeds the .* rating$/)
    expect(problem!.fix).toContain("D6 with a divider")
  })
})

describe("NodeMCU DevKit 1.0 against the schematic's own arithmetic", () => {
  const LEVELS = [
    [1, 1, 0, 0, 1, 1],
    [1, 1, 0, 1, 1, 0],
    [1, 1, 1, 0, 0, 1],
    [1, 1, 1, 1, 0, 0],
    [0, 0, 0, 0, 1, 1],
    [0, 0, 0, 1, 1, 0],
    [0, 0, 1, 0, 0, 1],
    [0, 0, 1, 1, 0, 0],
    [1, 0, 0, 0, 0, 1],
    [1, 0, 0, 1, 0, 0],
    [1, 0, 1, 0, 0, 1],
    [1, 0, 1, 1, 0, 0],
    [0, 1, 0, 0, 1, 0],
    [0, 1, 0, 1, 1, 0],
    [0, 1, 1, 0, 0, 0],
    [0, 1, 1, 1, 0, 0],
  ]
  it.each(LEVELS)("DTR %i, RTS %i, RST button %i, FLASH button %i: RST %i, GPIO0 %i", (dtr, rts, s1, s2, nrst, gpio0) => {
    const b = bench(null)
    b.loop.setPortLines(b.port, { open: true, dtr: !dtr, rts: !rts })
    b.part("RST", { pressed: s1 === 1 })
    b.part("FLASH", { pressed: s2 === 1 })
    b.run(0.1)
    const level = (v: number) => (v > 0.75 * 3.3 ? 1 : v < 0.25 * 3.3 ? 0 : v)
    expect([level(b.v("J1-13")), level(b.v("J2-4")), level(b.v("J2-11")), level(b.v("J2-5"))]).toEqual([nrst, gpio0, 0, 1])
  })
  it.each([
    [0.8, 0, 0.25],
    [1.6, 0, 0.5],
    [3.2, 0, 1],
    [1.65, 50e3, 0.4459],
    [1.65, 500e3, 0.2012],
  ])("%f V behind %f ohm gives %f V at the ADC pin", (volts, ohms, adc) => {
    const b = bench(null, ({ place, wire }, board) => {
      const v = place("supply", -14, 4, { value: "V1", voltage: String(volts) })
      wire(place("ground", -14, 12), "GND", board, "J1-10")
      if (!ohms) return wire(v, "V", board, "J1-1")
      const r = place("resistor", -8, 4, { value: String(ohms) })
      wire(v, "V", r, "1")
      wire(r, "2", board, "J1-1")
    })
    b.run(0.1)
    expect(b.v("J1-2")).toBeCloseTo(adc, 2)
  })
})

describe.skipIf(!built)("NodeMCU DevKit 1.0 running Arduino sketches", () => {
  it("Blink moves D4 and prints over USB; opening the port does not reset the board", () => {
    const b = bench("Blink")
    b.loop.setPortFormat(b.port, 115200, "8N1")
    b.loop.setPortLines(b.port, { open: true, dtr: true })
    const seen = new Set<string>()
    for (let i = 0; i < 40; i++) {
      b.run(0.02)
      seen.add(b.v("J2-5") > 2 ? "high" : "low")
    }
    expect(b.mcu().halted).toBeNull()
    expect([...seen].sort()).toEqual(["high", "low"])
    expect(b.text()).toContain("blink")
    expect(b.text().match(/setup\r\n/g)).toHaveLength(1)
  })
  it("RST restarts the sketch; FLASH held through it waits for an upload", () => {
    const b = bench("Blink")
    b.loop.setPortFormat(b.port, 115200, "8N1")
    b.loop.setPortLines(b.port, { open: true })
    b.run(0.4)
    b.part("RST", { pressed: true })
    b.run(0.05)
    b.part("RST", { pressed: false })
    b.run(0.4)
    expect(b.text().match(/setup\r\n/g)).toHaveLength(2)
    b.part("FLASH", { pressed: true })
    b.part("RST", { pressed: true })
    b.run(0.05)
    b.part("RST", { pressed: false })
    b.run(0.4)
    expect(b.text().match(/setup\r\n/g)).toHaveLength(2)
    expect(b.mcu().faults[0]).toContain("GPIO0")
  })
  it("A0 reads the divided voltage", () => {
    const b = bench("Periph", ({ place, wire }, board) => {
      const v = place("supply", -10, 4, { value: "V1", voltage: "1.6" })
      const g = place("ground", -10, 12)
      wire(v, "V", board, "J1-1")
      wire(g, "GND", board, "J1-10")
    })
    b.loop.setPortFormat(b.port, 9600, "8N1")
    b.loop.setPortLines(b.port, { open: true })
    b.run(0.45)
    const code = Number(/ready (\d+)/.exec(b.text())?.[1])
    expect(Math.abs(code - 512)).toBeLessThanOrEqual(2)
  })
  it("deep sleep wakes only through a wire from D0 to RST", () => {
    const sleep = (wired: boolean) => {
      const b = bench("Resets", ({ wire }, board) => {
        if (wired) wire(board, "J2-1", board, "J1-13")
      })
      b.loop.setPortFormat(b.port, 74880, "8N1")
      b.loop.setPortLines(b.port, { open: true })
      b.run(13.5)
      return b.text()
    }
    expect(sleep(false)).not.toContain("step 5")
    expect(sleep(true)).toContain("step 5 reason 5")
  }, 60000)
})

describe.skipIf(!existsSync(image("Sigma")))("sigma-delta on a NodeMCU pin", () => {
  it("an RC filter turns a 25% output into a quarter of 3.3 V", () => {
    const b = bench("Sigma", (f, board) => {
      const r = f.place("resistor", 30, 0, { value: "1 kΩ" })
      const c = f.place("capacitor", 36, 0, { value: "10 µF", vmax: "16 V" })
      f.wire(board, "J2-3", r, "1")
      f.wire(r, "2", c, "1")
      f.wire(c, "2", board, "J2-7")
      f.wire(r, "2", board, "J1-1")
    })
    b.loop.setPortFormat(b.port, 115200, "8N1")
    b.loop.setPortLines(b.port, { open: true, dtr: true })
    b.run(0.45)
    expect(b.text()).toContain("fast")
    b.run(0.06)
    let sum = 0
    for (let i = 0; i < 25; i++) {
      b.run(0.02)
      sum += b.v("J1-1")
    }
    expect(Math.abs(sum / 25 - 3.3 / 4)).toBeLessThan(0.04)
  })

  it("lights an LED at a quarter while the sketch sleeps in delay()", () => {
    let led = ""
    const b = bench("Sigma", (f, board) => {
      const r = f.place("resistor", 30, 0, { value: "330 Ω" })
      const d = f.place("led", 36, 0, { value: "red", imax: "20 mA" })
      led = d.id
      f.wire(board, "J2-3", r, "1")
      f.wire(r, "2", d, "1")
      f.wire(d, "2", board, "J2-7")
    })
    b.run(0.7)
    let level = 0
    for (let i = 0; i < 25; i++) {
      b.run(0.02)
      level += b.loop.snapshot()!.parts[partKey(led, "LED")]!.amps ?? 0
    }
    expect(level / 25).toBeGreaterThan(0.5e-3)
    expect(level / 25).toBeLessThan(1.6e-3)
  })
})

describe.skipIf(!existsSync(image("Pixels")))("WS2812 pixels fed by I²S on RX", () => {
  it("light in the colours the sketch sent", () => {
    let stick = ""
    const b = bench("Pixels", (f, board) => {
      const s = f.place("led-stick-8", 40, 0, { value: "WS2812B-V5" })
      stick = s.id
      f.wire(board, "J2-12", s, "DIN")
      f.wire(board, "J1-15", s, "VDD")
      f.wire(board, "J2-7", s, "GND")
    })
    b.run(0.6)
    const pixels = b.loop.snapshot()!.digital[stick] as AddressableSnapshot
    expect(pixels.faults).toEqual([])
    expect(pixels.words.slice(0, 4).map((w) => w.slice(0, 3).map((c) => c.value))).toEqual([[0, 255, 0], [64, 0, 0], [2, 1, 200], [0, 0, 0]])
  })
})

describe.skipIf(!built)("the ESP8266's boot log on a port at 115200", () => {
  it("is marked as sent at 74880 baud, and the sketch after it as clean text", () => {
    const b = bench("Blink")
    b.loop.setPortFormat(b.port, 115200, "8N1")
    b.loop.setPortLines(b.port, { open: true, dtr: true })
    b.run(0.5)
    const chunks = b.loop.snapshot()!.serial[b.port]
    const marked = chunks.filter((c) => c.note === "74880")
    expect(marked.some((c) => c.kind === "framing")).toBe(true)
    expect(chunks.filter((c) => c.kind === "framing" && !c.note)).toEqual([])
    expect(String.fromCharCode(...chunks.filter((c) => c.kind === "rx" && !c.note).flatMap((c) => c.bytes))).toContain("setup\r\n")
  })
})
