import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { pico2 } from "@/schematic/components/pico-2"
import { partKey } from "@/schematic/types"
import { spawnNodeCore } from "../../scripts/lib/core-threads"
import { CLOCKS, CLR, ctrlAt, flashImage, padAt, RESETS, SIO, T0, T1, XOSC } from "../lib/rp2350"
import { hostOn } from "../lib/core-on"
import { boardBench } from "../lib/board-bench"
import { grounded } from "../lib/supply-bench"

const LEFT = "GP0 GP1 GND GP2 GP3 GP4 GP5 GND GP6 GP7 GP8 GP9 GND GP10 GP11 GP12 GP13 GND GP14 GP15"
const RIGHT = "GP16 GP17 GND GP18 GP19 GP20 GP21 GND GP22 RUN GP26 GP27 AGND GP28 ADC_VREF 3V3 3V3_EN GND VSYS VBUS"
const V33 = "J0-36"
const ENABLE = "J0-37"
const VSYS = "J0-39"
const VBUS = "J0-40"
const RUN = "J0-30"
const GND = "J0-3"

/** A program that drives the pins in `high` and `low`, their pads at a DRIVE setting of 0 to 3 (RP2350 datasheet, PADS_BANK0 GPIO registers). */
const driving = (high: number, low = 0, strength = 1) =>
  new Uint8Array(
    flashImage((a) => {
      const store = (at: number, v: number) => {
        a.li(T0, at)
        a.li(T1, v)
        a.sw(T1, 0, T0)
      }
      store(RESETS + CLR, (1 << 6) | (1 << 9))
      for (let pin = 0; pin < 29; pin++)
        if (((high | low) >>> pin) & 1) {
          store(padAt(pin), 0x46 | (strength << 4))
          store(ctrlAt(pin), 5)
        }
      store(SIO + 0x18, high)
      store(SIO + 0x38, high | low)
      a.label("wait")
      a.j("wait")
    }),
  )

const bench = (image?: string | Uint8Array, name?: string) => boardBench("pico-2", "pico2", image, name)

describe("raspberry pi pico 2", () => {
  it("has its forty contacts in order, counted down the left edge and up the right one (Pico 2 datasheet, figure 2)", () => {
    const at = (n: number) => pico2.pins.find((p) => p.id === `J0-${n}`)!
    expect(Array.from({ length: 20 }, (_, i) => at(i + 1).label).join(" ")).toBe(LEFT)
    expect(Array.from({ length: 20 }, (_, i) => at(i + 21).label).join(" ")).toBe(RIGHT)
    expect(at(20).y - at(1).y).toBe(19)
    expect(at(21).y - at(40).y).toBe(19)
    expect(at(40).x - at(1).x).toBe(10)
  })

  it("makes 3.3 V of the cable's 5 V, a Schottky below it on VSYS, and lets VSYS down to 1.8 V feed it (Pico 2 datasheet, 5.5)", () => {
    const usb = bench()
    usb.start()
    usb.run(0.2)
    expect.soft(usb.volts(VBUS)).toBeNear(5, 0.05)
    expect.soft(usb.volts(VSYS)).toBeGreaterThan(4.5)
    expect.soft(usb.volts(VSYS)).toBeLessThan(4.95)
    expect.soft(usb.volts(V33)).toBeNear(3.3, 0.05)
    const cell = bench()
    const source = cell.place("battery", 20, 0, { chem: "alkaline", cells: "2" })
    cell.wire(source, "+", cell.board, VSYS)
    cell.wire(source, "-", cell.board, GND)
    cell.set("USB", { on: false })
    cell.start()
    cell.run(0.2)
    expect.soft(cell.volts(V33)).toBeNear(3.3, 0.05)
    expect.soft(cell.volts(VBUS)).toBeLessThan(0.5)
    expect.soft(cell.volts(VSYS), "two AA cells, below what they make").toBeLessThan(3.25)
  })

  it("draws the power of a 3.3 V load from two cells, over the converter's 90 % (RT6150B datasheet, features)", () => {
    const drawn = (load: boolean) => {
      const b = bench()
      const source = b.place("battery", 20, 0, { chem: "alkaline", cells: "2" })
      b.wire(source, "+", b.board, VSYS)
      b.wire(source, "-", b.board, GND)
      if (load) {
        const r = b.place("resistor", 20, 30, { value: "33 Ω", power: "1" })
        b.wire(r, "1", b.board, V33)
        b.wire(r, "2", b.board, GND)
      }
      b.set("USB", { on: false })
      b.start()
      b.run(0.2)
      return Math.abs(b.loop.snapshot()!.readings.find((r) => r.object === source.id)!.current) * b.volts(VSYS)
    }
    expect(drawn(true) - drawn(false)).toBeNear((3.3 * 3.3) / 33 / 0.9, 0.01)
  })

  it("blinks the green LED on GP25 twice a second", () => {
    const b = bench("blink.bin")
    b.start()
    const changes: number[] = []
    let last = false
    b.run(1.6, () => {
      if (b.lit() === last) return
      last = b.lit()
      changes.push(b.loop.snapshot()!.time)
    })
    expect(changes.length).toBeGreaterThanOrEqual(5)
    changes.slice(2).forEach((at, i) => expect.soft(at - changes[i], "on to on, off to off").toBeNear(0.5, 0.02))
    expect(b.loop.snapshot()!.damage).toEqual({})
  })

  it("stops while RUN is low and starts anew when it is let go", () => {
    const b = bench("blink.bin")
    const low = b.place("logic-state", 20, 20)
    b.wire(low, "OUT", b.board, RUN)
    grounded(b, b.board)
    b.doc.parts[partKey(low.id, "S")] = { on: true }
    b.start()
    b.run(0.2)
    expect.soft(b.mcu().instructions).toBeGreaterThan(1000)
    b.doc.parts[partKey(low.id, "S")] = { on: false }
    b.loop.setParts({ ...b.doc.parts })
    b.run(0.2)
    const still = b.mcu().instructions
    b.run(0.2)
    expect.soft(b.mcu().instructions).toBe(still)
    b.doc.parts[partKey(low.id, "S")] = { on: true }
    b.loop.setParts({ ...b.doc.parts })
    b.run(0.2)
    expect.soft(b.mcu().instructions).toBeGreaterThan(1000)
  })

  it("turns off with 3V3_EN at ground (Pico 2 datasheet, 5.4)", () => {
    const b = bench("blink.bin")
    b.wire(b.board, ENABLE, b.board, GND)
    b.start()
    b.run(0.2)
    expect(b.volts(V33)).toBeLessThan(0.3)
  })

  it("waits for an upload when BOOTSEL is held as the power comes back, and says so", () => {
    const b = bench("blink.bin")
    b.start()
    b.run(0.1)
    b.set("USB", { on: false })
    b.set("BOOTSEL", { pressed: true })
    b.run(1)
    b.set("USB", { on: true })
    b.run(0.3)
    expect(b.mcu().faults).toEqual([])
    expect(b.problems()).toEqual(["info: U1 is in USB boot"])
    expect(b.mcu().instructions).toBe(0)
  })

  it("takes 5 V on a digital pin only while it has its own supply: 3.63 V without (RP2350 datasheet, table 1680)", () => {
    const b = bench(driving(0))
    const source = b.place("dc-source", 30, 0, { value: "5 V" })
    b.wire(source, "+", b.board, "J0-4")
    b.wire(source, "-", b.board, GND)
    b.start()
    b.run(0.2)
    expect.soft(b.problems()).toEqual([])
    b.set("USB", { on: false })
    b.run(1.5)
    expect.soft(b.problems()).toContain("error: U1: 5.0 V on GP2 with the chip off")
    expect.soft(b.loop.snapshot()!.damage).toEqual({})
  })

  it("holds the pins to 100 mA together, not each (RP2350 datasheet, table 1683)", () => {
    const total = (pins: number) => {
      const b = bench(driving((1 << pins) - 1, 0, 3))
      for (const id of [1, 2, 4, 5].slice(0, pins)) {
        const load = b.place("resistor", 10 * id, 30, { value: "33 Ω", power: "2" })
        b.wire(load, "1", b.board, `J0-${id}`)
        b.wire(load, "2", b.board, GND)
      }
      b.start()
      b.run(0.2)
      return b.problems()
    }
    expect.soft(total(2)).toEqual([])
    expect.soft(total(4)).toEqual([expect.stringMatching(/^warning: U1: the pins give 1[45]\d mA in all$/)])
  })

  it("reports two outputs at opposite levels on one wire", () => {
    const b = bench(driving(1 << 3, 1 << 4))
    b.wire(b.board, "J0-5", b.board, "J0-6")
    b.start()
    b.run(0.2)
    expect(b.problems()).toEqual(["error: U1: GP3 and GP4 drive against each other"])
  })

  it("reports 3V3 shorted to ground, and RUN held low as a reset with the supply on", () => {
    const report = (from: string, to: string) => {
      const b = bench(driving(0))
      b.wire(b.board, from, b.board, to)
      b.start()
      b.run(0.2)
      return { problems: b.problems(), reset: b.mcu().heldInReset ?? false }
    }
    expect.soft(report(V33, "J0-38")).toEqual({ problems: ["error: U1: 3V3 is shorted to ground"], reset: false })
    expect.soft(report(RUN, "J0-28")).toEqual({ problems: ["warning: U1 is held in reset"], reset: true })
  })

  it("drops 0.68 V at the current of the pad's drive strength, 2, 4, 8 or 12 mA (RP2350 datasheet, table 1683)", () => {
    for (const [strength, amps] of [2e-3, 4e-3, 8e-3, 12e-3].entries()) {
      const b = bench(driving(1 << 2, 0, strength))
      const load = b.place("resistor", 30, 0, { value: `${2.62 / amps} Ω` })
      b.wire(load, "1", b.board, "J0-4")
      b.wire(load, "2", b.board, GND)
      b.start()
      b.run(0.1)
      expect.soft(b.volts("J0-4"), `${amps * 1e3} mA`).toBeNear(2.62, 0.02)
    }
  })

  it("converts the pin's voltage right after the program lets its pull-down go", async () => {
    const ADC = 0x400a0000
    const b = bench(
      new Uint8Array(
        flashImage((a) => {
          const store = (at: number, v: number) => {
            a.li(T0, at)
            a.li(T1, v)
            a.sw(T1, 0, T0)
          }
          store(RESETS + CLR, 0x1fffffff)
          store(XOSC, 0xfabaa0)
          store(CLOCKS + 0x6c, 0x860)
          store(padAt(26), 0x14)
          store(ADC, 1)
          a.li(T0, 200000)
          a.label("settle")
          a.addi(T0, T0, -1)
          a.bnez(T0, "settle")
          store(padAt(26), 0x80)
          store(ADC, 5)
          a.label("wait")
          a.j("wait")
        }),
      ),
    )
    const halves = [b.place("resistor", 30, 0, { value: "10 kΩ" }), b.place("resistor", 40, 0, { value: "10 kΩ" })]
    b.wire(halves[0], "1", b.board, V33)
    b.wire(halves[1], "1", b.board, GND)
    for (const r of halves) b.wire(r, "2", b.board, "J0-31")
    b.start()
    b.run(0.2)
    const { memory } = await hostOn(b.loop, b.board.id).inspect({ ranges: [{ addr: ADC + 4, size: 4 }] })
    expect(new DataView(memory[0].bytes.buffer).getUint32(0, true)).toBeNear(2048, 2)
  })

  it("says what is wrong with a file it cannot run", () => {
    const blink = readFileSync(join(import.meta.dirname, "../data/pico2/blink.bin"))
    for (const [name, data, said] of [
      ["note.bin", Buffer.from("a note, not a program"), "error: U1 runs no program"],
      ["end.hex", Buffer.from(":00000001FF\n"), "error: U1 cannot run end.hex"],
      ["blink.bin", blink, undefined],
    ] as const) {
      const b = bench(new Uint8Array(data), name)
      b.start()
      b.run(0.05)
      expect.soft(b.problems()[0], name).toBe(said)
      expect.soft(b.mcu().running, name).toBe(said === undefined)
    }
  })

  it("stamps the USB log by the bench's clock across a power cut, the core in a worker", async () => {
    const b = bench("hello_usb.bin")
    b.loop.spawnCore = () => spawnNodeCore()
    b.start()
    const log: { t: number; text: string }[] = []
    const seen = (text: string) => log.filter((l) => l.text.includes(text)).map((l) => l.t)
    const until = async (text: string, count: number) => {
      const from = b.loop.snapshot()?.time ?? 0
      while (seen(text).length < count && (b.loop.snapshot()?.time ?? 0) < from + 3) {
        b.run(0.01, () => log.push(...(b.loop.snapshot()?.usbLog[b.board.id] ?? [])))
        await new Promise((done) => setTimeout(done, 0))
      }
    }
    await until("connected (D+", 1)
    const off = b.loop.snapshot()!.time
    b.set("USB", { on: false })
    log.push(...(b.run(0.4).usbLog[b.board.id] ?? []))
    await until("disconnected", 1)
    const again = b.loop.snapshot()!.time
    b.set("USB", { on: true })
    await until("connected (D+", 2)
    b.loop.dispose()
    expect(seen("disconnected")).toEqual([expect.closeTo(off, 1)])
    expect(seen("connected (D+")).toEqual([expect.closeTo(0, 0), expect.closeTo(again, 1)])
  })

  it("prints over its own USB port to the PC", () => {
    const b = bench("hello_usb.bin")
    b.start()
    const port = `${b.board.id}:USB:0`
    let heard = ""
    const listen = () => {
      for (const c of b.loop.snapshot()?.serial?.[port] ?? []) if (c.kind === "rx") heard += new TextDecoder().decode(Uint8Array.from(c.bytes))
    }
    b.run(1, listen)
    expect(b.loop.snapshot()!.ports[port]?.plugged, JSON.stringify(b.mcu().usb)).toBe(true)
    b.loop.setPortLines(port, { open: true, dtr: true, rts: true })
    b.run(2.5, listen)
    expect(heard).toContain("Hello, world!")
  })
})
