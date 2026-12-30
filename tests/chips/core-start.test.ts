import { assert, describe, expect, it, vi } from "vitest"
import { bench } from "@/schematic/code/draw"
import { absorb, builder, copied } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey, type Schematic } from "@/schematic/types"
import { STM32F746IG } from "@/mcu/chip"
import { parsePad, Stm32 } from "@/mcu/stm32f429"
import { AvrCore } from "@/sim/avr-core"
import { SimLoop } from "@/sim/loop"
import { PicCore } from "@/sim/pic-core"
import { spawnNodeCore } from "../../scripts/lib/core-threads"
import { coreOn, hostOn } from "../lib/core-on"
import { buffer, example, exampleBase64 } from "../lib/firmware"

const PIND = 0x29
const AVR_START_UP_MS = 65
const LISTENING_FROM_MS = AVR_START_UP_MS + 15

const BOARDS = [
  {
    def: "arduino-nano", image: "avr-blink.elf", dq: "J1-5", vdd: "J2-4", gnd: "J2-2", usb: true,
    level: (loop: SimLoop, id: string) => {
      const host = hostOn(loop, id)
      assert(host instanceof AvrCore)
      return (host.mcu.read(PIND) >> 2) & 1
    },
  },
  {
    def: "weact-blackpill-f411", image: "nucleo-blink.elf", dq: "P2-6", vdd: "P1-3", gnd: "P1-2", usb: true,
    level: (loop: SimLoop, id: string) => Number(coreOn(loop, id).gpio[0].inputLevel(9)),
  },
  {
    def: "pic16f628a", image: "pic-blink.hex", dq: "RB4", vdd: "VDD", gnd: "VSS", usb: false,
    level: (loop: SimLoop, id: string) => {
      const host = hostOn(loop, id)
      assert(host instanceof PicCore)
      return Number(host.mcu.portb.pin(4))
    },
  },
] as const

function thermometer(board: (typeof BOARDS)[number]) {
  const b = builder(GRID)
  const u = b.place(board.def, 0, 0, { firmware: board.image, firmwareData: exampleBase64(board.image) })
  const ds = b.place("ds18b20", 60, 20, { temperature: "22" })
  const r = b.place("resistor", 70, 10, { value: "4.7 kΩ", power: "0.25" })
  b.wire(u, board.vdd, ds, "VDD")
  b.wire(u, board.gnd, ds, "GND")
  b.wire(u, board.dq, ds, "DQ")
  b.wire(r, "1", u, board.vdd)
  b.wire(r, "2", ds, "DQ")
  if (!board.usb) {
    const v5 = b.place("supply", -9, -10, { value: "+5V", voltage: "5 V" })
    const gnd = b.place("ground", -9, 40)
    b.wire(v5, "V", u, "VDD")
    b.wire(u, "VSS", gnd, "GND")
    const mclr = b.place("resistor", -20, -10, { value: "10 kΩ", power: "0.25" })
    b.wire(mclr, "1", v5, "V")
    b.wire(mclr, "2", u, "RA5")
  }
  return { doc: b.doc, u, ds }
}

const earlierBench = () =>
  bench("earlier", (c) => {
    const r = c.part("resistor", { ref: "R1", at: [0, 0], props: { value: "1 kΩ" } })
    c.wire(c.supply(-5, -4, 5), r.pin("1"))
    c.wire(c.ground(10, 10), r.pin("2"))
    return { r }
  }, GRID).doc

function rig(first: Schematic, spawnCore: SimLoop["spawnCore"] = null) {
  const loop = new SimLoop()
  loop.spawnCore = spawnCore
  let clock = 0
  const load = (doc: Schematic) => {
    loop.setDoc(doc)
    loop.setParts(doc.parts)
  }
  const run = (ms: number) => {
    const end = clock + ms
    while (clock < end - 1e-9) loop.advance((clock = Math.min(end, clock + 5)))
  }
  load(first)
  loop.setRunning(true)
  loop.advance(0)
  return { loop, load, run }
}

describe.each(BOARDS)("$def started in a bench that is already running", (board) => {
  it("reads the idle 1-Wire line as high, whenever it is loaded", () => {
    for (const at of [0, 25, 60, 100, 300]) {
      const { doc, u, ds } = thermometer(board)
      const { loop, load, run } = rig(at ? earlierBench() : doc)
      run(at)
      if (at) load(doc)
      for (let ms = LISTENING_FROM_MS; ms <= 400; ms += 40) {
        run(ms === LISTENING_FROM_MS ? ms : 40)
        expect.soft(loop.snapshot()!.pinVoltage[pinKey(ds.id, "DQ")], `loaded at ${at} ms: DQ after ${ms} ms`).toBeGreaterThan(3)
        expect.soft(board.level(loop, u.id), `loaded at ${at} ms: the pin's input after ${ms} ms`).toBe(1)
      }
      loop.dispose()
    }
  })

  it("keeps its clock on the bench's from the moment it starts", () => {
    const { doc, u } = thermometer(board)
    const { loop, load, run } = rig(earlierBench())
    run(100)
    load(doc)
    run(200)
    const core = loop.snapshot()!.mcus[u.id]
    expect(core.time).toBeGreaterThan(0.19)
    expect(core.time).toBeLessThan(0.2001)
  })
})

describe("a Nano on a running bench", () => {
  const board = BOARDS[0]

  it("reads the idle line as high after its USB cable was out for 20 ms, whenever that was", () => {
    for (const at of [20, 60, 100, 250]) {
      const { doc, u } = thermometer(board)
      const { loop, run } = rig(doc)
      const usb = partKey(u.id, "USB")
      run(at)
      loop.setParts({ ...doc.parts, [usb]: { on: false } })
      run(20)
      loop.setParts({ ...doc.parts, [usb]: { on: true } })
      for (let ms = LISTENING_FROM_MS; ms <= 400; ms += 40) {
        run(ms === LISTENING_FROM_MS ? ms : 40)
        expect.soft(board.level(loop, u.id), `out at ${at} ms: the pin's input after ${ms} ms`).toBe(1)
      }
      loop.dispose()
    }
  })

  it("does not hear long after a power cut what a terminal was sending during it", () => {
    const b = builder(GRID)
    const u = b.place("arduino-nano", 0, 0, { firmware: board.image, firmwareData: exampleBase64(board.image) })
    const term = b.place("serial-terminal", 4, -10, { baud: "9600" })
    b.wire(u, "VCP-TX", term, "RX")
    b.wire(u, "VCP-RX", term, "TX")
    const { loop, run } = rig(b.doc)
    const usb = partKey(u.id, "USB")
    const text = () => loop.snapshot()!.terminals[term.id].text
    run(1000)
    loop.sendSerial(term.id, "x".repeat(200))
    run(50)
    expect.soft(text(), "the sketch echoes in capitals").toContain("X")
    loop.setParts({ ...b.doc.parts, [usb]: { on: false } })
    run(20)
    loop.setParts({ ...b.doc.parts, [usb]: { on: true } })
    run(330)
    const heard = text().length
    run(1200)
    expect.soft(text().slice(heard), "after the last byte has left the terminal").not.toContain("X")
    loop.sendSerial(term.id, "avr")
    run(100)
    expect.soft(text(), "a byte sent later").toContain("AVR")
  })

  it("starts over at the bench's present when its fuses change", () => {
    const { doc, u } = thermometer(board)
    const { loop, run, load } = rig(doc)
    run(1000)
    load({ ...doc, objects: doc.objects.map((o) => (o.id === u.id ? { ...o, props: { ...o.props, fuseExtended: "0xFC" } } : o)) })
    run(100)
    const core = loop.snapshot()!.mcus[u.id]
    expect(core.time).toBeGreaterThan(0.09)
    expect(core.time).toBeLessThan(0.11)
  })
})

describe("a core that starts over while the bench goes on", () => {
  it("takes after a software reset the level that was already on its way to a pad", () => {
    const mcu = new Stm32(STM32F746IG)
    mcu.load(buffer(example("lab1-f746.elf")), "lab1-f746.elf")
    const pad = parsePad("PA9")!
    const reads = () => (mcu.gpio[pad.port].inputLevel(pad.pin) ? 1 : 0)
    mcu.runUntil(1e-3)
    mcu.setPadAt(pad, false, mcu.time)
    mcu.setPadAt(pad, true, 3e-3)
    mcu.cpu.resetRequested = true
    mcu.cpu.stop = true
    mcu.runUntil(2e-3)
    expect(mcu.cpu.resetRequested, "the reset is done").toBe(false)
    expect(reads(), "low before the rise").toBe(0)
    while (mcu.time < 5e-3) mcu.runUntil(5e-3)
    expect(reads(), "high after it").toBe(1)
  })

  it("runs from the bench's present when a second board makes it leave its worker", async () => {
    const blink = { firmware: "nucleo-blink.elf", firmwareData: exampleBase64("nucleo-blink.elf") }
    const alone = builder(GRID)
    const u = alone.place("nucleo-f429zi", 0, 0, blink)
    const { loop, load, run } = rig(alone.doc, () => spawnNodeCore())
    loop.setTiming({ mode: "fixed", precision: 1 })
    await vi.waitUntil(() => !loop.booting, { timeout: 60_000, interval: 5 })
    run(400)
    expect(loop.snapshot()!.mcus[u.id].host).toBe("worker (pipelined)")
    const peer = builder(GRID)
    const v = peer.place("nucleo-f429zi", 80, 0, blink)
    peer.wire(u, "CN10-31", v, "CN10-31")
    peer.wire(u, "CN8-11", v, "CN8-11")
    const both = copied(alone.doc)
    absorb(both, peer.doc)
    load(both)
    await vi.waitUntil(() => !loop.booting, { timeout: 60_000, interval: 5 })
    run(50)
    expect(loop.snapshot()!.mcus[u.id].host).toBe("in-process")
    const core = loop.snapshot()!.mcus[u.id]
    expect(core.time, "the 50 ms since the move, not the whole run again").toBeNear(0.05, 0.002)
    loop.dispose()
  }, 110_000)
})
