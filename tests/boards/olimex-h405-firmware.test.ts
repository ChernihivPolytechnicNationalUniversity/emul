/** The Olimex STM32-H405 running its starting project from the prebuilt image: 168 MHz from its 8 MHz crystal. */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { STM32F405RG } from "@/mcu/chip"
import { builder } from "@/schematic/builder"
import { h405Blink } from "@/schematic/examples/discovery"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey, type PlacedObject } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { coreOn, engineOn } from "../lib/core-on"
import { FIRMWARE } from "../lib/firmware"
import { EYE_SETTLED } from "../lib/eye"
import { periods, startingProject } from "../lib/starting-project"

describe("olimex-h405 blink", () => {
  const b = startingProject(h405Blink, "olimex-stm32-h405")
  it("runs at 168 MHz and blinks STAT with a 1 s period", () => {
    const on = b.onsets("STAT", 3.2)
    expect(on.length).toBeGreaterThanOrEqual(3)
    expect(b.status()).toMatchObject({ halted: null, sysclk: 168e6 })
    for (const p of periods(on.slice(1))) expect(p, `${p}`).toBeCloseTo(1, 1)
  })
  it("blinks every 200 ms while BUT is held", () => {
    b.press("BUT", true)
    const on = b.onsets("STAT", 1.3)
    expect(on.length).toBeGreaterThanOrEqual(5)
    b.press("BUT", false)
    for (const p of periods(on.slice(1))) expect(p, `${p}`).toBeCloseTo(0.2, 1)
  })
})

// Sampled at RESET: the first start after programming is the programmer's own.
describe("olimex-h405 boot bridges at RESET", () => {
  function afterReset(bridges: Record<string, { on: boolean }>, seconds: number) {
    const b = startingProject(h405Blink, "olimex-stm32-h405", bridges)
    b.onsets("STAT", 0.1)
    b.press("RESET", true)
    b.onsets("STAT", EYE_SETTLED)
    b.press("RESET", false)
    const blinks = b.onsets("STAT", seconds)
    const core = b.core()
    return { blinks, atZero: core.bus.memoryAt(0)?.name, pc: core.cpu.pc, sleeping: core.cpu.sleeping, halted: core.cpu.halted, features: [...core.unmodelled.features.keys()], system: STM32F405RG.flash.system }
  }
  it("with B0 high starts system memory, where a stub stands in for ST's bootloader and says so", () => {
    const got = afterReset({ B0: { on: true } }, 1.5)
    expect.soft(got.atZero, "aliased at 0").toBe("SYSTEM")
    expect.soft(got.pc >= got.system.base && got.pc < got.system.base + got.system.size, `PC 0x${got.pc.toString(16)} in system memory`).toBe(true)
    expect.soft(got.halted, "not halted").toBeNull()
    expect.soft(got.sleeping, "asleep on the stub's WFI").toBe(true)
    expect.soft(got.features, "reported").toContain("system bootloader (BOOT0 high)")
    expect.soft(got.blinks, "STAT dark").toEqual([])
  })
  it("with both bridges high starts SRAM, whose empty vector table stops the core", () => {
    const got = afterReset({ B0: { on: true }, B1: { on: true } }, 1.5)
    expect.soft(got.atZero, "aliased at 0").toBe("SRAM")
    expect.soft(got.halted, "stopped on SRAM's empty vectors").not.toBeNull()
    expect.soft(got.features, "not the bootloader").not.toContain("system bootloader (BOOT0 high)")
    expect.soft(got.blinks, "STAT dark").toEqual([])
  })
  it("ignores B1 while B0 is low, and starts the flash", () => {
    const got = afterReset({ B1: { on: true } }, 2.2)
    expect.soft(got.atZero, "aliased at 0").toBe("FLASH")
    expect.soft(got.blinks.length, "STAT blinks").toBeGreaterThanOrEqual(2)
  })
})

describe("olimex-h405 supply current while blinking", () => {
  const b = builder(GRID)
  const u = b.place("olimex-stm32-h405", 0, 0)
  b.doc.parts[partKey(u.id, "USB")] = { on: false }
  u.props = { ...u.props, firmwareData: readFileSync(join(FIRMWARE, "prebuilt", "h405-blink.U1.elf")).toString("base64") }
  const usb5v = b.place("dc-source", 90, 0, { value: "5 V", rint: "1 mΩ" })
  const gnd = b.place("ground", 90, 20)
  const lead = b.wire(usb5v, "+", u, "EXT2-23")
  b.wire(usb5v, "-", gnd, "GND")
  b.wire(gnd, "GND", u, "EXT2-25")
  const loop = new SimLoop()
  loop.setDoc(b.doc)
  loop.setParts(b.doc.parts)
  loop.setRunning(true)
  let clock = 0
  const run = (ms: number) => {
    const end = clock + ms
    while (clock < end) loop.advance((clock += 5))
  }
  const core = () => coreOn(loop, u.id)
  const reg = (addr: number) => core().bus.read(addr, 4) >>> 0
  run(500)
  loop.snapshot()
  run(2000)
  const snap = loop.snapshot()!

  it("runs at 168 MHz with the ART on in Scale 1, and clocks GPIOA, GPIOC, PWR and SYSCFG alone", () => {
    expect.soft(core().clocks, "HCLK, PCLK1, PCLK2").toMatchObject({ hclk: 168e6, pclk1: 42e6, pclk2: 84e6 })
    expect.soft(reg(0x40023830), "AHB1ENR: GPIOA, GPIOC and the CCM's reset bit").toBe((1 << 20) | 0b101)
    expect.soft(reg(0x40023834), "AHB2ENR").toBe(0)
    expect.soft(reg(0x40023840), "APB1ENR: PWR").toBe(1 << 28)
    expect.soft(reg(0x40023844), "APB2ENR: SYSCFG").toBe(1 << 14)
    expect.soft(reg(0x40023c00) & 0x700, "ACR: ICEN, DCEN, PRFTEN").toBe(0x700)
    expect.soft(reg(0x40007000) & (1 << 14), "VOS: Scale 1").toBe(1 << 14)
    expect.soft(reg(0x40023800) & ((1 << 0) | (1 << 16) | (1 << 18) | (1 << 24)), "HSION, HSEON (crystal), PLLON").toBe((1 << 0) | (1 << 16) | (1 << 24))
  })

  // Table 20: 40 mA at 168 MHz. Table 28: GPIOA, GPIOC, PWR and SYSCFG on their buses. HSE oscillator 532 µA, HSI 60 µA.
  it("the F405 draws the 41.58 mA that DS8626 Tables 20 and 28 add up to", () => {
    const want = 40e-3 + (2.7 + 2.54) * 168e-6 + 1.0 * 42e-6 + 0.74 * 84e-6 + 532e-6 + 60e-6
    expect.soft(snap.mcus[u.id]!.power.current, "the F405's supply current").toBeNear(want, 1e-9)
  })

  // The UM names neither the firmware nor the clock behind its "around 0.04 A" (§5.3).
  it("the board draws the sum of its parts, within a quarter of the manual's 0.04 A (UM §5.3)", () => {
    const board = Math.abs(snap.wireCurrent[lead.id] ?? 0)
    const leds = (snap.parts[partKey(u.id, "PWR")]?.amps ?? 0) + (snap.parts[partKey(u.id, "STAT")]?.amps ?? 0)
    const fromParts = snap.mcus[u.id]!.power.current + 3.305 / 630 + leds + 5 / 37e3 + 5 / 43e3
    expect.soft(board, "the 5 V supply's current, itemised").toBeNearRel(fromParts, 0.02)
    expect.soft(board, "against the UM's 0.04 A").toBeNearRel(0.04, 0.25)
  })
})

describe("olimex-h405 losing its LM1117 on VIN", () => {
  const { doc, place, wire } = builder(GRID)
  const u = place("olimex-stm32-h405", 0, 0)
  doc.parts[partKey(u.id, "USB")] = { on: false }
  u.props = { ...u.props, firmwareData: readFileSync(join(FIRMWARE, "prebuilt", "h405-blink.U1.elf")).toString("base64") }
  const vin = place("dc-source", 80, 0, { value: "5 V" })
  const gnd = place("ground", 80, 10)
  wire(vin, "+", u, "EXT2-26")
  wire(vin, "-", gnd, "GND")
  wire(gnd, "GND", u, "EXT2-25")
  const loop = new SimLoop()
  const failures: { fatal: boolean; reason: string }[] = []
  loop.onFailure = (f) => failures.push({ fatal: f.damage.fatal, reason: f.damage.reason })
  let clock = 0
  const restart = () => {
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
  }
  const status = () => loop.snapshot()!.mcus[u.id]
  function onsets(seconds: number) {
    const out: number[] = []
    let was = false
    for (let t = 0; t < seconds * 200; t++) {
      clock += 5
      loop.advance(clock)
      const on = !!loop.snapshot()!.parts[partKey(u.id, "STAT")]?.on
      if (on && !was) out.push(clock / 1000)
      was = on
    }
    return out
  }
  const rail = () => loop.snapshot()!.pinVoltage[pinKey(u.id, "EXT1-5")]!

  it("loses the regulator at 21 V (TI LM1117 §7.1), runs from another 3.3 V, and burns at 6 V", () => {
    restart()
    expect.soft(onsets(2.2).length, "5 V on VIN").toBeGreaterThanOrEqual(2)

    // C2, the 16 V tantalum, holds: a second under its 21.12 V surge limit, of the 30 s allowed.
    vin.props = { ...vin.props, value: "21 V" }
    restart()
    onsets(0.1)
    let blinks = onsets(1)
    expect.soft(failures, "21 V on VIN: one non-fatal failure, the regulator's").toEqual([{ fatal: false, reason: expect.stringMatching(/^voltage 2[01]\.\d+ V exceeds the 20\.00 V rating$/) }])
    expect.soft(rail(), "21 V on VIN: the rail").toBeLessThan(0.5)
    expect.soft(blinks, "21 V on VIN: STAT dark").toEqual([])
    expect.soft(status().halted, "21 V on VIN: the die is not dead").toBeNull()

    const bench = place("dc-source", 80, 30, { value: "3.3 V", rint: "0.01 Ω" })
    const benchGnd = place("ground", 80, 40)
    wire(bench, "+", u, "EXT1-5")
    wire(bench, "-", benchGnd, "GND")
    wire(benchGnd, "GND", u, "EXT1-6")
    restart()
    blinks = onsets(2.2)
    expect.soft(rail(), "3.3 V on the rail: the rail").toBeNear(3.3, 0.01)
    expect.soft(blinks.length, "3.3 V on the rail: STAT blinks again").toBeGreaterThanOrEqual(2)
    expect.soft(status().halted, "3.3 V on the rail: not halted").toBeNull()
    expect.soft(loop.snapshot()!.damage[u.id]?.fatal, "3.3 V on the rail: the board's damage stays the regulator's").toBe(false)

    bench.props = { ...bench.props, value: "6 V" }
    restart()
    onsets(0.2)
    const damage = loop.snapshot()!.damage[u.id]
    expect.soft(damage?.fatal, "6 V on the rail: fatal now").toBe(true)
    expect.soft(failures[1], "6 V on the rail: the F405's own failure, after the regulator's, while the rail's 30 µF of decoupling charges to 6 V").toEqual({ fatal: true, reason: expect.stringMatching(/^voltage [4-6]\.\d\d V exceeds the 4\.00 V rating$/) })
    expect.soft(status().halted, "6 V on the rail: the die is dead").toMatch(/burnt out: voltage [4-6]\.\d\d V exceeds the 4\.00 V rating/)
  })
})

describe("olimex-h405 loaded by its F405", () => {
  const BLINK = readFileSync(join(FIRMWARE, "prebuilt", "h405-blink.U1.elf")).toString("base64")
  function running(wiring: (b: ReturnType<typeof builder>, board: PlacedObject) => void, usb = true) {
    const b = builder(GRID)
    const board = b.place("olimex-stm32-h405", 0, 0, { vbat: "open" })
    board.props = { ...board.props, firmwareData: BLINK }
    b.doc.parts[partKey(board.id, "USB")] = { on: usb }
    wiring(b, board)
    const sim = new SimLoop()
    sim.setDoc(b.doc)
    sim.setParts(b.doc.parts)
    sim.setRunning(true)
    let t = 0
    const run = (ms: number) => {
      const end = t + ms
      while (t < end) sim.advance((t += 5))
    }
    const parts = (key: string, state: Record<string, boolean>) => {
      b.doc.parts[key] = state
      sim.setParts(b.doc.parts)
    }
    const bus = () => coreOn(sim, board.id).bus
    const r = (a: number) => bus().read(a, 4) >>> 0
    const w = (a: number, v: number) => bus().write(a, v >>> 0, 4)
    const engine = () => engineOn(sim)
    return { b, board, sim, run, parts, r, w, engine }
  }
  const startLse = (r: (a: number) => number, w: (a: number, v: number) => void, run: (ms: number) => void) => {
    w(0x40023840, r(0x40023840) | (1 << 28))
    w(0x40007000, r(0x40007000) | (1 << 8))
    w(0x40023870, 1)
    run(2200)
  }

  it("loads a 2.4 V rail with the very current the inspector reports", { tags: ["slow"] }, () => {
    const t = running((b, board) => {
      const src = b.place("dc-source", 90, 0, { value: "2.4 V", rint: "1 mΩ" })
      const gnd = b.place("ground", 90, 20)
      b.wire(src, "+", board, "EXT1-5")
      b.wire(src, "-", gnd, "GND")
      b.wire(gnd, "GND", board, "EXT1-6")
    }, false)
    t.run(600)
    const snap = t.sim.snapshot()!
    const engine = t.engine()
    const supply = engine.net.elements.findIndex((el) => el.kind === "R" && el.live === "$idd" && el.object === t.board.id)
    const drawn = Math.abs(engine.readings()[supply].current)
    expect.soft(drawn, "through the F405's supply element at 2.4 V").toBeNearRel(snap.mcus[t.board.id]!.power.current, 0.01)
  })

  it("loads a cell on VBAT of a board never powered with 0.1 µA (DS8626 Table 25)", { tags: ["slow"] }, () => {
    let lead: { id: string } | undefined
    const t = running((b, board) => {
      const cell = b.place("battery", 80, 0, { chem: "li-mno2", capacity: "0.22 Ah" })
      const gnd = b.place("ground", 80, 10)
      lead = b.wire(cell, "+", board, "EXT1-23")
      b.wire(cell, "-", gnd, "GND")
      b.wire(gnd, "GND", board, "EXT1-6")
    }, false)
    t.run(200)
    t.sim.snapshot()
    t.run(300)
    expect.soft(Math.abs(t.sim.snapshot()!.wireCurrent[lead!.id] ?? 0), "never powered").toBeNearRel(0.1e-6, 0.02)
  })

  it("takes nothing from a cell on VBAT while VDD is up and RESET held (RM0090 §5.1.2)", { tags: ["slow"] }, () => {
    let lead: { id: string } | undefined
    const t = running((b, board) => {
      const cell = b.place("battery", 80, 0, { chem: "li-mno2", capacity: "0.22 Ah" })
      const gnd = b.place("ground", 80, 10)
      lead = b.wire(cell, "+", board, "EXT1-23")
      b.wire(cell, "-", gnd, "GND")
      b.wire(gnd, "GND", board, "EXT1-6")
    })
    t.run(300)
    t.parts(partKey(t.board.id, "RESET"), { pressed: true })
    t.run(200)
    t.sim.snapshot()
    t.run(300)
    expect.soft(Math.abs(t.sim.snapshot()!.wireCurrent[lead!.id] ?? 0), "RESET held").toBeLessThan(1e-9)
  })

  it("loads VBAT by Table 25 at 3.3 V and then at 1.9 V within one outage", { tags: ["slow"] }, () => {
    let feed: { id: string } | undefined
    let sw: PlacedObject | undefined
    const t = running((b, board) => {
      const high = b.place("dc-source", 90, 0, { value: "3.3 V", rint: "1 mΩ" })
      const low = b.place("dc-source", 90, 20, { value: "1.9 V", rint: "1 mΩ" })
      sw = b.place("switch", 84, 0)
      const r = b.place("resistor", 84, 20, { value: "1 kΩ" })
      const gnd = b.place("ground", 96, 30)
      const node = b.place("resistor", 78, 10, { value: "1 mΩ" })
      b.wire(high, "+", sw, "1")
      b.wire(sw, "2", node, "1")
      b.wire(low, "+", r, "1")
      b.wire(r, "2", node, "1")
      feed = b.wire(node, "2", board, "EXT1-23")
      b.wire(high, "-", gnd, "GND")
      b.wire(low, "-", gnd, "GND")
      b.wire(gnd, "GND", board, "EXT1-6")
      b.doc.parts[partKey(sw.id, "SW")] = { on: true }
    })
    t.run(200)
    startLse(t.r, t.w, t.run)
    t.parts(partKey(t.board.id, "USB"), { on: false })
    t.run(500)
    t.sim.snapshot()
    t.run(300)
    const atHigh = t.sim.snapshot()!
    const vHigh = atHigh.pinVoltage[pinKey(t.board.id, "EXT1-23")]!
    const table25 = (v: number) => (v <= 2.4 ? 0.62e-6 + ((v - 1.8) / 0.6) * 0.11e-6 : 0.73e-6 + ((v - 2.4) / 0.9) * 0.23e-6)
    expect.soft(Math.abs(atHigh.wireCurrent[feed!.id] ?? 0), `at ${vHigh.toFixed(2)} V`).toBeNearRel(table25(vHigh), 0.02)
    t.parts(partKey(sw!.id, "SW"), { on: false })
    t.run(200)
    t.sim.snapshot()
    t.run(300)
    const atLow = t.sim.snapshot()!
    const vLow = atLow.pinVoltage[pinKey(t.board.id, "EXT1-23")]!
    expect.soft(vLow, "the low source through 1 kΩ").toBeNear(1.9, 0.01)
    expect.soft(Math.abs(atLow.wireCurrent[feed!.id] ?? 0), `at ${vLow.toFixed(2)} V`).toBeNearRel(table25(vLow), 0.02)
  })

  it("loads VBAT with the reset state's 0.1 µA once it dropped out and came back within one outage", { tags: ["slow"] }, () => {
    let feed: { id: string } | undefined
    let sw: PlacedObject | undefined
    const t = running((b, board) => {
      const cell = b.place("dc-source", 90, 0, { value: "3.3 V", rint: "1 mΩ" })
      sw = b.place("switch", 84, 0)
      const pull = b.place("resistor", 84, 20, { value: "1 MΩ" })
      const node = b.place("resistor", 78, 10, { value: "1 mΩ" })
      const gnd = b.place("ground", 96, 30)
      b.wire(cell, "+", sw, "1")
      b.wire(sw, "2", node, "1")
      b.wire(pull, "1", node, "1")
      b.wire(pull, "2", gnd, "GND")
      feed = b.wire(node, "2", board, "EXT1-23")
      b.wire(cell, "-", gnd, "GND")
      b.wire(gnd, "GND", board, "EXT1-6")
      b.doc.parts[partKey(sw.id, "SW")] = { on: true }
    })
    t.run(200)
    startLse(t.r, t.w, t.run)
    t.parts(partKey(t.board.id, "USB"), { on: false })
    t.run(300)
    t.parts(partKey(sw!.id, "SW"), { on: false })
    t.run(300)
    t.parts(partKey(sw!.id, "SW"), { on: true })
    t.run(200)
    t.sim.snapshot()
    t.run(300)
    expect.soft(Math.abs(t.sim.snapshot()!.wireCurrent[feed!.id] ?? 0), "back at 3.3 V, the domain reset").toBeNearRel(0.1e-6, 0.02)
  })

  it("adds Table 39's 12 mA while a sector erase keeps the flash busy, and nothing once done or reset", () => {
    const t = running(() => {})
    t.run(400)
    const current = () => t.sim.snapshot()!.mcus[t.board.id]!.power.current
    t.sim.snapshot()
    t.run(100)
    const idle = current()
    const erase = () => {
      t.w(0x40023c04, 0x45670123)
      t.w(0x40023c04, 0xcdef89ab)
      t.w(0x40023c10, (2 << 8) | (1 << 1) | (11 << 3) | (1 << 16))
    }
    erase()
    t.run(400)
    expect.soft(current() - idle, "0.4 s into the erase").toBeNear(12e-3, 0.2e-3)
    t.run(500)
    expect.soft(current() - idle, "0.9 s in").toBeNear(12e-3, 0.2e-3)
    t.run(300)
    expect.soft(current() - idle, "0.9–1.2 s: the erase's last 0.1 s of the window's 0.3").toBeNear(12e-3 / 3, 0.3e-3)
    t.run(200)
    expect.soft(current() - idle, "done").toBeNear(0, 0.2e-3)
    erase()
    t.run(300)
    t.parts(partKey(t.board.id, "RESET"), { pressed: true })
    t.run(50)
    t.parts(partKey(t.board.id, "RESET"), { pressed: false })
    t.run(400)
    expect.soft(current() - idle, "after a RESET in the middle of one").toBeNear(0, 0.2e-3)
  })
})
