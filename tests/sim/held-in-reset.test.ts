import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { ldi, out, prog, rjmp } from "../lib/avr-asm"

const PORTB = 5
const DDRB = 4
const LINES = { SRCLR: "PB0", OE: "PB1", RCLK: "PB2", SRCLK: "PB3", SER: "PB4" } as const
const PINS = Object.keys(LINES) as (keyof typeof LINES)[]
const HIGH_PINS_FIRST = 0b10101

function intelHex(words: readonly number[]) {
  const bytes = words.flatMap((word) => [word & 255, word >> 8])
  const record = [bytes.length, 0, 0, 0, ...bytes]
  const checksum = -record.reduce((sum, byte) => sum + byte, 0) & 255
  return `:${[...record, checksum].map((byte) => byte.toString(16).padStart(2, "0")).join("")}\r\n:00000001FF`
}

function registerOnAMega(levels: number, pull: "+5V" | "ground" | null) {
  const b = builder(GRID)
  const firmware = intelHex(prog(ldi(16, 0b11111), ldi(17, levels), out(PORTB, 17), out(DDRB, 16), rjmp(-1)))
  const mega = b.place("atmega328p", 0, 0, { firmware: "levels.hex", firmwareData: Buffer.from(firmware).toString("base64") })
  const register = b.place("hc595", 80, 0)
  const rail = b.place("supply", -20, -20, { value: "+5V", voltage: "5 V" })
  const ground = b.place("ground", -20, 60)
  const reset = b.place("logic-state", -60, 20, { vdd: "5 V" })
  for (const pin of ["VCC", "AVCC"]) b.wire(rail, "V", mega, pin)
  b.wire(mega, "GND", ground, "GND")
  b.wire(reset, "OUT", mega, "PC6")
  b.wire(rail, "V", register, "VCC")
  b.wire(register, "GND", ground, "GND")
  for (const [k, pin] of PINS.entries()) {
    b.wire(mega, LINES[pin], register, pin)
    if (!pull) continue
    const resistor = b.place("resistor", 120, 6 * k, { value: "10 kΩ" })
    b.wire(resistor, "1", register, pin)
    b.wire(resistor, "2", pull === "+5V" ? rail : ground, pull === "+5V" ? "V" : "GND")
  }
  const loop = new SimLoop()
  loop.setDoc(b.doc)
  loop.setProbes(PINS.map((pin) => ({ id: pin, a: pinKey(register.id, pin), b: null })))
  const release = (on: boolean) => loop.setParts({ ...b.doc.parts, [partKey(reset.id, "S")]: { on } })
  release(true)
  loop.setRunning(true)
  let clock = 0
  loop.advance(0)
  const seen: Record<string, boolean[]> = Object.fromEntries(PINS.map((pin) => [pin, []]))
  const run = (ms: number) => {
    for (let k = 0; k < ms; k++) {
      loop.advance((clock += 1))
      const volts = loop.snapshot()!.pinVoltage
      for (const pin of PINS) {
        const high = volts[pinKey(register.id, pin)]! > 2.5
        if (seen[pin].at(-1) !== high) seen[pin].push(high)
      }
    }
  }
  run(120)
  for (const pin of PINS) seen[pin].splice(0, seen[pin].length - 1)
  return { release, run, seen, volts: (pin: string) => loop.snapshot()!.pinVoltage[pinKey(register.id, pin)]! }
}

describe("the control lines of a 74HC595 while the microcontroller that drives them is held in reset", () => {
  for (const pull of ["+5V", "ground"] as const)
    for (const levels of [HIGH_PINS_FIRST, ~HIGH_PINS_FIRST & 0b11111])
      it(`10 kΩ to ${pull}, driven ${levels.toString(2).padStart(5, "0")} before: every line goes to its resistor, once, and stays`, () => {
        const bench = registerOnAMega(levels, pull)
        for (const [k, pin] of PINS.entries()) expect.soft(bench.seen[pin], `${pin} as the firmware drives it`).toEqual([!!((levels >> k) & 1)])
        bench.release(false)
        bench.run(100)
        for (const [k, pin] of PINS.entries()) {
          const [before, after] = [!!((levels >> k) & 1), pull === "+5V"]
          expect.soft(bench.volts(pin), pin).toBeNear(after ? 5 : 0, 0.05)
          expect.soft(bench.seen[pin], `${pin}: no extra edge`).toEqual(before === after ? [before] : [before, after])
        }
      })
})
