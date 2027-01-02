/**
 * The STM32 profiles the boards carry, as bare chips in the palette: every signal pin of the
 * package at its datasheet number, and the board's own firmware running on the chip with
 * nothing but a crystal and an LED drawn around it.
 *
 * Pin numbers: DS8626 Rev 9 Table 7 (STM32F405/407, LQFP64, LQFP100 and LQFP144 columns), DS10314 Rev 8
 * Table 8 (STM32F411, UFQFPN48), DS9716 Rev 11 and DS10086 Rev 5 Table 8 (STM32F401xC/xE,
 * UFQFPN48), DS10198 Rev 11 Figure 16 (STM32L476, LQFP64). I/O counts: Table 2 of each (F407Vx 82, F405RG and
 * L476Rx 51, F411Cx and F401Cx 36).
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { builder, disconnect } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import { parseElf } from "@/mcu/elf"
import { partKey, pinKey, type PlacedObject, type Schematic } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { spawnNodeCore } from "../../scripts/lib/core-threads"
import { coreOn } from "../lib/core-on"
import { FIRMWARE } from "../lib/firmware"
import { patchWords } from "../lib/patch-elf"
import { registerScript } from "../lib/register-script"

const LQFP100 = { VBAT: 6, PC13: 7, PH0: 12, PH1: 13, NRST: 14, VSSA: 20, VDDA: 22, PA0: 23, PA13: 72, PA14: 76, PD2: 83, BOOT0: 94, PE1: 98, PE2: 1 }
const LQFP144 = { VBAT: 6, PC13: 7, PF0: 10, PH0: 23, PH1: 24, NRST: 25, VSSA: 31, VDDA: 33, PA0: 34, PG13: 128, BOOT0: 138, PE1: 142, PE2: 1 }
const F767_LQFP144 = {
  PE2: 1, PE3: 2, PE4: 3, PE5: 4, PE6: 5, VBAT: 6, PC13: 7, PC14: 8, PC15: 9, PF0: 10,
  PF1: 11, PF2: 12, PF3: 13, PF4: 14, PF5: 15, PF6: 18, PF7: 19, PF8: 20, PF9: 21, PF10: 22,
  PH0: 23, PH1: 24, NRST: 25, PC0: 26, PC1: 27, PC2: 28, PC3: 29, VSSA: 31, "VREF+": 32, VDDA: 33,
  PA0: 34, PA1: 35, PA2: 36, PA3: 37, PA4: 40, PA5: 41, PA6: 42, PA7: 43, PC4: 44, PC5: 45,
  PB0: 46, PB1: 47, PB2: 48, PF11: 49, PF12: 50, PF13: 53, PF14: 54, PF15: 55, PG0: 56, PG1: 57,
  PE7: 58, PE8: 59, PE9: 60, PE10: 63, PE11: 64, PE12: 65, PE13: 66, PE14: 67, PE15: 68, PB10: 69,
  PB11: 70, VCAP_1: 71, PB12: 73, PB13: 74, PB14: 75, PB15: 76, PD8: 77, PD9: 78, PD10: 79, PD11: 80,
  PD12: 81, PD13: 82, PD14: 85, PD15: 86, PG2: 87, PG3: 88, PG4: 89, PG5: 90, PG6: 91, PG7: 92,
  PG8: 93, VDDUSB: 95, PC6: 96, PC7: 97, PC8: 98, PC9: 99, PA8: 100, PA9: 101, PA10: 102, PA11: 103,
  PA12: 104, PA13: 105, VCAP_2: 106, PA14: 109, PA15: 110, PC10: 111, PC11: 112, PC12: 113, PD0: 114, PD1: 115,
  PD2: 116, PD3: 117, PD4: 118, PD5: 119, VDDSDMMC: 121, PD6: 122, PD7: 123, PG9: 124, PG10: 125, PG11: 126,
  PG12: 127, PG13: 128, PG14: 129, PG15: 132, PB3: 133, PB4: 134, PB5: 135, PB6: 136, PB7: 137, BOOT0: 138,
  PB8: 139, PB9: 140, PE0: 141, PE1: 142, PDR_ON: 143,
}
const LQFP64 = { VBAT: 1, PC13: 2, PH0: 5, PH1: 6, NRST: 7, VSSA: 12, VDDA: 13, PA0: 14, PA13: 46, PA14: 49, PD2: 54, BOOT0: 60, PB9: 62 }
const F446_LQFP64 = {
  VBAT: 1, PC13: 2, PC14: 3, PC15: 4, PH0: 5, PH1: 6, NRST: 7, PC0: 8, PC1: 9, PC2: 10, PC3: 11,
  VSSA: 12, VDDA: 13, PA0: 14, PA1: 15, PA2: 16, PA3: 17, PA4: 20, PA5: 21, PA6: 22, PA7: 23, PC4: 24,
  PC5: 25, PB0: 26, PB1: 27, PB2: 28, PB10: 29, VCAP_1: 30, PB12: 33, PB13: 34, PB14: 35, PB15: 36,
  PC6: 37, PC7: 38, PC8: 39, PC9: 40, PA8: 41, PA9: 42, PA10: 43, PA11: 44, PA12: 45, PA13: 46,
  PA14: 49, PA15: 50, PC10: 51, PC11: 52, PC12: 53, PD2: 54, PB3: 55, PB4: 56, PB5: 57, PB6: 58,
  PB7: 59, BOOT0: 60, PB8: 61, PB9: 62,
}
const UFQFPN48 = { VBAT: 1, PC13: 2, PH0: 5, PH1: 6, NRST: 7, VSSA: 8, VDDA: 9, PA0: 10, PA13: 34, PA14: 37, BOOT0: 44, PB9: 46 }

const CHIPS = [
  { id: "stm32f767zi", name: "STM32F767ZI", pkg: "LQFP144", io: 114, at: F767_LQFP144, source: "DS11532 pp. 18, 57, 66–85", vdd: [17, 30, 39, 52, 62, 72, 84, 108, 131, 144], vss: [16, 38, 51, 61, 83, 94, 107, 120, 130], ports: "ABCDEFGH" },
  { id: "stm32f407vg", name: "STM32F407VG", pkg: "LQFP100", io: 82, at: LQFP100, vdd: [11, 19, 28, 50, 75, 100], vss: [10, 27, 74, 99], ports: "ABCDEH" },
  { id: "stm32f407zg", name: "STM32F407ZG", pkg: "LQFP144", io: 114, at: LQFP144, vdd: [17, 30, 39, 52, 62, 72, 84, 95, 108, 121, 131, 144], vss: [16, 38, 51, 61, 83, 94, 107, 120, 130], ports: "ABCDEFGH" },
  { id: "stm32f446re", name: "STM32F446RE", pkg: "LQFP64", io: 50, at: F446_LQFP64, source: "DS10693 pp. 14, 40, 46–57", vdd: [19, 32, 48, 64], vss: [18, 31, 47, 63], ports: "ABCDH" },
  { id: "stm32f405rg", name: "STM32F405RG", pkg: "LQFP64", io: 51, at: LQFP64, vdd: [19, 32, 48, 64], vss: [18, 63], ports: "ABCDH" },
  { id: "stm32l476rg", name: "STM32L476RG", pkg: "LQFP64", io: 51, at: { ...LQFP64, VDDUSB: 48 }, vdd: [19, 32, 64], vss: [18, 31, 47, 63], ports: "ABCDH" },
  { id: "stm32f411ce", name: "STM32F411CE", pkg: "UFQFPN48", io: 36, at: UFQFPN48, vdd: [24, 36, 48], vss: [23, 35, 47], ports: "ABCH" },
  { id: "stm32f401cc", name: "STM32F401CC", pkg: "UFQFPN48", io: 36, at: UFQFPN48, vdd: [24, 36, 48], vss: [23, 35, 47], ports: "ABCH" },
  { id: "stm32f401ce", name: "STM32F401CE", pkg: "UFQFPN48", io: 36, at: UFQFPN48, vdd: [24, 36, 48], vss: [23, 35, 47], ports: "ABCH" },
]

function started(doc: Schematic, spawnCore: SimLoop["spawnCore"] = null) {
  const loop = new SimLoop()
  loop.spawnCore = spawnCore
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  let clock = 0
  const run = (ms: number) => {
    for (const end = clock + ms; clock < end; ) loop.advance((clock += 1))
    return loop.snapshot()!
  }
  return { loop, run }
}

describe("STM32 bare chips", () => {
  it("stand in the palette's Microcontrollers with their own core", () => {
    for (const { id, name, pkg } of CHIPS) expect.soft(getDef(id), id).toMatchObject({ category: "mcus", chip: id, name, info: { Package: pkg } })
  })

  it("bring out every I/O the package bonds, and only those (DS10693 pp. 14, 40, 46–57)", () => {
    for (const { id, io, ports, source } of CHIPS) {
      const label = source ? `${id} (${source})` : id
      const gpio = getDef(id)!.pins.filter((p) => p.mcu)
      expect.soft(gpio, label).toHaveLength(io)
      expect.soft(new Set(gpio.map((p) => p.id[1])), label).toEqual(new Set(ports))
    }
  })

  it("number their pins as the datasheet's pin table (DS10693 pp. 40, 46–57)", () => {
    for (const { id, at, vdd, vss, source } of CHIPS) {
      const label = source ? `${id} (${source})` : id
      const pin = (name: string) => getDef(id)!.pins.find((p) => p.id === name)
      for (const [name, n] of Object.entries(at)) expect.soft(pin(name)?.connectorPin, `${label} ${name}`).toBe(n)
      expect.soft(pin("VDD")?.note, label).toBe(`all ${vdd.length} VDD pads: pins ${vdd.join(", ")}`)
      expect.soft(pin("VSS")?.note, label).toBe(`all ${vss.length} VSS pads: pins ${vss.join(", ")}`)
    }
  })
})

describe("STM32 bare chip on a cell", () => {
  it("keeps a backup register through a loss of VDD while VBAT has a cell, and loses it without (RM0090 §5.1.2, RM0351 §5.1.5)", () => {
    const PWR_CR = 0x40007000
    const RTC_BKP0R = 0x40002850
    const WORD = 0x5a17c0de
    const left = (id: string, cell: boolean) => {
      const clock = id.startsWith("stm32l4") ? 0x40021058 : 0x40023840
      const image = registerScript([[clock, (1 << 28) | (1 << 10)], [PWR_CR, 1 << 8], [RTC_BKP0R, WORD]])
      const b = builder(GRID)
      const dd = b.place(id, 0, 0, { firmware: "backup.elf", firmwareData: image.toString("base64") })
      const gnd = b.place("ground", -20, 20)
      const v33 = b.place("supply", -30, 0, { value: "+3V3", voltage: "3.3 V" })
      const mains = b.place("switch", -20, 0)
      b.wire(v33, "V", mains, "1")
      b.wire(mains, "2", dd, "VDD")
      b.wire(mains, "2", dd, "VDDA")
      b.wire(dd, "VSS", gnd, "GND")
      if (cell) b.wire(b.place("supply", -30, 10, { value: "+3V", voltage: "3 V" }), "V", dd, "VBAT")
      const { loop, run } = started(b.doc)
      const key = partKey(mains.id, "SW")
      const word = () => coreOn(loop, dd.id).bus.read(RTC_BKP0R, 4) >>> 0
      loop.setParts({ [key]: { on: true } })
      run(5)
      const written = word()
      loop.setParts({ [key]: { on: false } })
      run(50)
      return [written, word()]
    }
    for (const { id } of CHIPS) {
      expect.soft(left(id, true), `${id}: with a cell`).toEqual([WORD, WORD])
      expect.soft(left(id, false), `${id}: VBAT open`).toEqual([WORD, 0])
    }
  })
})

describe.each(["stm32f401cc", "stm32f401ce", "stm32f405rg", "stm32f407vg", "stm32f407zg", "stm32f411ce", "stm32f429zi", "stm32f446re", "stm32f746ig", "stm32f767zi", "stm32l476rg"])("STM32 bare chip %s with a supply pin missing", (id) => {
  const firmware = "exam-pvd.elf"
  const image = patchWords(readFileSync(join(FIRMWARE, "examples", firmware)), { g_pfnVectors: 0x20010000 })
  const chipOn = (pins: string[], more?: (at: { dd: PlacedObject; gnd: PlacedObject; v33: PlacedObject } & ReturnType<typeof builder>) => void) => {
    const b = builder(GRID)
    const dd = b.place(id, 0, 0, { firmware, firmwareData: image.toString("base64") })
    const v33 = b.place("supply", -10, 0, { value: "+3V3", voltage: "3.3 V" })
    const gnd = b.place("ground", -10, 10)
    b.wire(dd, "VSS", gnd, "GND")
    for (const pin of pins) b.wire(v33, "V", dd, pin)
    more?.({ ...b, dd, v33, gnd })
    const { loop, run } = started(b.doc)
    return { ...b, dd, loop, run, status: () => loop.snapshot()!.mcus[dd.id] }
  }

  it("runs on VDD and VDDA, and stays in reset without either, saying which", () => {
    const both = chipOn(["VDD", "VDDA"])
    both.run(5)
    expect.soft(both.status(), "both").toMatchObject({ powered: true, running: true, halted: null, analogSupply: null })
    expect.soft(both.status().instructions, "both: runs").toBeGreaterThan(0)
    const digital = chipOn(["VDD"])
    digital.run(5)
    expect.soft(digital.status(), "VDD alone").toMatchObject({ powered: false, analogSupply: "VDDA is at 0.00 V" })
    expect.soft(digital.status().instructions, "VDD alone: runs nothing").toBe(0)
    const analog = chipOn(["VDDA"])
    analog.run(5)
    expect.soft(analog.status(), "VDDA alone").toMatchObject({ powered: false, analogSupply: null })
  })

  it("starts when VDDA is switched on and stops when it is switched off", () => {
    const b = chipOn(["VDD"], ({ place, wire, dd, v33 }) => {
      const sw = place("switch", -20, -10)
      wire(v33, "V", sw, "1")
      wire(sw, "2", dd, "VDDA")
    })
    const lever = b.doc.objects.find((o) => o.def === "switch")!
    const turn = (on: boolean) => {
      b.loop.setParts({ [partKey(lever.id, "SW")]: { on } })
      b.run(3)
      return b.status().powered
    }
    expect([turn(false), turn(true), turn(false), turn(true)]).toEqual([false, true, false, true])
  })
})

describe("STM32 bare chip past its supply's absolute maximum", () => {
  it("an stm32l476rg burns above 4 V on VDD (DS10198 Rev 11, Table 20)", () => {
    const damaged = (voltage: string) => {
      const { doc, place, wire } = builder(GRID)
      const dd = place("stm32l476rg", 0, 0)
      const rail = place("supply", -10, 0, { voltage })
      wire(rail, "V", dd, "VDD")
      wire(rail, "V", dd, "VDDA")
      wire(dd, "VSS", place("ground", -10, 10), "GND")
      return started(doc).run(20).damage[dd.id]?.fatal ?? false
    }
    expect([damaged("3.6 V"), damaged("4.2 V")]).toEqual([false, true])
  })
})

describe("STM32 bare chip rails that feed only some circuits", () => {
  const STACK_INSIDE_128K = 0x20010000
  const image = patchWords(readFileSync(join(FIRMWARE, "examples", "open746-ports.elf")), { g_pfnVectors: STACK_INSIDE_128K })
  const bench = parseElf(new Uint8Array(image).buffer).symbols.find((s) => s.name === "bench")!.value
  const DRIVE = 1
  const LISTEN_PULLED_UP = 3
  const MEASURE = 4
  const ANALOG = bench + 34
  const powered = async (id: string, rails: Record<string, string>, more?: (b: ReturnType<typeof builder>, chip: PlacedObject, gnd: PlacedObject) => void) => {
    const b = builder(GRID)
    const dd = b.place(id, 0, 0, { firmware: "open746-ports.elf", firmwareData: image.toString("base64") })
    const gnd = b.place("ground", -10, 40)
    b.wire(dd, "VSS", gnd, "GND")
    Object.entries(rails).forEach(([pin, voltage], i) => b.wire(b.place("supply", -10, 4 * i, { voltage }), "V", dd, pin))
    more?.(b, dd, gnd)
    const { loop, run } = started(b.doc)
    run(5)
    let sequence = 0
    const order = async (command: number, pad = 0xffff) => {
      const word = (value: number) => new Uint8Array(new Uint32Array([value]).buffer)
      await loop.inspect(dd.id, { write: [[8, command], [12, pad], [0, ++sequence]].map(([at, value]) => ({ kind: "memory" as const, addr: bench + at, bytes: word(value) })) })
      return run(5)
    }
    const word = async (addr: number, size: 2 | 4) => {
      const { bytes } = (await loop.inspect(dd.id, { ranges: [{ addr, size }] }))!.memory[0]
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      return size === 2 ? view.getUint16(0, true) : view.getUint32(0, true)
    }
    return { dd, order, word, loop, run, ...b }
  }

  it.each([
    { id: "stm32f446re", vcap: ["VCAP_1"], uf: 4.7, bor3Start: 0x0fffaae2, source: "DS10693 pp. 40, 76–80, 117, RM0390 pp. 86, 95, 112" },
    { id: "stm32f767zi", vcap: ["VCAP_1", "VCAP_2"], uf: 2.2, bor3Start: 0xffffaaf2, source: "DS11532 pp. 106, 110, 112–113, 156–157, RM0410 pp. 114, 143" },
  ])("holds $id in reset on NRST or brown-out and feeds VCAP by voltage scale ($source)", async ({ id, vcap, uf, bor3Start }) => {
    const reset = await powered(id, { VDD: "3.3 V", VDDA: "3.3 V" })
    const nrst = reset.place("supply", -10, 12)
    reset.wire(nrst, "V", reset.dd, "NRST")
    for (const [volts, up] of [[1.11, false], [1.78, false], [1.79, true], [1.12, true]] as const) {
      nrst.props = { voltage: `${volts} V` }
      reset.loop.setDoc(reset.doc)
      expect.soft(reset.run(1).mcus[reset.dd.id].powered, `NRST at ${volts} V`).toBe(up)
    }
    reset.loop.dispose()

    for (const [bor, falling, rising, vos, volts] of [
      [3, 1.68, 1.72, 1, 1.14],
      [2, 2.19, 2.29, 2, 1.26],
      [1, 2.50, 2.59, 3, 1.32],
      [0, 2.83, 2.92, 0, 1.14],
    ]) {
      const levels = [3.3, falling + 0.01, falling - 0.01, rising - 0.01, rising + 0.01]
      const switches: string[] = []
      const capacitors: string[] = []
      const { dd, loop, run } = await powered(id, {}, (b, chip, gnd) => {
        b.wire(chip, "VDD", chip, "VDDA")
        levels.forEach((v, i) => {
          const rail = b.place("supply", 40, i * 6, { voltage: `${v} V` })
          const sw = b.place("switch", 35, i * 6)
          b.wire(rail, "V", sw, "1")
          b.wire(sw, "2", chip, "VDD")
          switches.push(partKey(sw.id, "SW"))
          b.doc.parts[switches[i]] = { on: i === 0 }
        })
        for (const pin of vcap) {
          const cap = b.place("capacitor", 20, pin === "VCAP_1" ? 0 : 6, { value: `${uf} µF` })
          capacitors.push(pinKey(cap.id, "1"))
          b.wire(chip, pin, cap, "1")
          b.wire(cap, "2", gnd, "GND")
        }
      })
      const { bus } = coreOn(loop, dd.id)
      const rcc = 0x40023800
      bus.write32(rcc + 0x40, bus.read32(rcc + 0x40) | (1 << 28))
      bus.write32(rcc, bus.read32(rcc) & ~(1 << 24))
      bus.write32(0x40007000, vos << 14)
      bus.write32(rcc, bus.read32(rcc) | (1 << 24))
      const scaled = run(1)
      bus.write32(rcc, bus.read32(rcc) & ~(1 << 24))
      const resetScale = run(1)
      for (const pin of vcap) {
        expect.soft(scaled.pinVoltage[pinKey(dd.id, pin)], `${pin} at VOS ${vos}`).toBeNear(volts, 0.001)
        expect.soft(resetScale.pinVoltage[pinKey(dd.id, pin)], `${pin} with PLL off`).toBeNear(1.14, 0.001)
      }
      loop.setTiming({ mode: "adaptive", precision: 1 })
      bus.write32(rcc, bus.read32(rcc) | (1 << 24))
      const changed = run(1)
      const steady = run(10)
      for (const key of capacitors) {
        const charge = steady.pinCurrent[key] * (steady.time - changed.time)
        expect.soft(charge, `settled ${uf} µF at VOS ${vos}, charge within 1 mV`).toBeNear(0, uf * 1e-6 * 0.001)
      }
      loop.setTiming({ mode: "fixed", precision: 1 })
      bus.write32(0x40023c08, 0x08192a3b)
      bus.write32(0x40023c08, 0x4c5d6e7f)
      bus.write32(0x40023c14, bor3Start | (bor << 2))
      for (const [i, up] of [true, true, false, false, true].entries()) {
        loop.setParts(Object.fromEntries(switches.map((key, j) => [key, { on: j === i }])))
        expect.soft(run(1).mcus[dd.id].powered, `BOR_LEV ${bor}, ${levels[i]} V`).toBe(up)
      }
      loop.dispose()
    }
    const { doc, place, wire } = builder(GRID)
    const bor3 = registerScript([[0x40023c08, 0x08192a3b], [0x40023c08, 0x4c5d6e7f], [0x40023c14, bor3Start]])
    const chip = place(id, 0, 0, { firmware: "bor.elf", firmwareData: bor3.toString("base64") })
    const supply = place("supply", -10, 0, { voltage: "3.3 V" })
    for (const pin of ["VDD", "VDDA"]) wire(supply, "V", chip, pin)
    wire(chip, "VSS", place("ground", -10, 10), "GND")
    const { loop, run } = started(doc, spawnNodeCore)
    try {
      expect(run(5).mcus[chip.id].powered).toBe(true)
      const low = { ...doc, objects: doc.objects.map(o => o === supply ? { ...o, props: { voltage: "2.75 V" } } : o) }
      loop.setDoc(low)
      expect(run(5).mcus[chip.id].powered, "BOR3 at 2.75 V").toBe(false)
      loop.setDoc({ ...low, objects: low.objects.map(o => o === chip ? { ...o, props: { firmware: "open746-ports.elf", firmwareData: image.toString("base64") } } : o) })
      expect(run(5).mcus[chip.id].powered, "factory options at 2.75 V after loading in a worker").toBe(true)
    } finally {
      loop.dispose()
    }
  })

  it.each([
    { id: "stm32f446re", rail: "VDD", pads: ["PA5"], adjacent: [], loaded: { pin: "PA5", ohms: 392.9, volts: 3.1432 }, source: "DS10693 pp. 48, 52, 76, 117–120, ST LQFP64 IBIS lines 11465, 11569",
      inputs: [{ pin: "PC6", rising: 1.11, falling: 0.59 }], outside: [{ volts: 5.3, warning: "FTf PC6 operation above 5.20 V" }] },
    { id: "stm32f746ig", rail: "VDDUSB", pads: ["PA11", "PA12", "PB14", "PB15"], adjacent: ["PA10", "PB13"], source: "DS10916 pp. 104, 144–145" },
    { id: "stm32f767zi", rail: "VDDUSB", pads: ["PA11", "PA12", "PB14", "PB15"], adjacent: ["PA10", "PB13"], loaded: { pin: "PA10", ohms: 362.5, volts: 2.9 }, source: "DS11532 pp. 106, 109, 156–159" },
    { id: "stm32f767zi", rail: "VDDSDMMC", pads: ["PD6", "PD7", "PG9", "PG10", "PG11", "PG12"], adjacent: ["PD5", "PG13"], source: "DS11532 pp. 106, 108, 156–158, RM0410 p. 120",
      inputs: [{ pin: "PF0", rising: 1.785, falling: 1.115 }, { pin: "PG9", rising: 1.11, falling: 0.59 }] },
  ])("drive and read $id pads on $rail under load ($source)", async ({ id, rail, pads, adjacent, loaded, inputs, outside = [] }) => {
    for (const { pin, rising, falling } of inputs ?? []) {
      const b = await powered(id, { VDD: "3.3 V", VDDA: rail === "VDD" ? "1.8 V" : "3.3 V", [rail]: "1.8 V" })
      const source = b.place("supply", 40, 0)
      b.wire(source, "V", b.dd, pin)
      for (const [volts, bit] of [[rising - 0.01, 0], [rising + 0.01, 1], [1.8, 1], [falling + 0.01, 1], [falling - 0.01, 0]]) {
        source.props = { voltage: `${volts} V` }
        b.loop.setDoc(b.doc)
        b.run(1)
        const levels = await b.word(bench + 16 + 2 * (pin.charCodeAt(1) - 65), 2)
        expect.soft((levels >> Number(pin.slice(2))) & 1, `${pin} at ${volts} V`).toBe(bit)
      }
      for (const { volts, warning } of outside) {
        source.props = { voltage: `${volts} V` }
        b.loop.setDoc(b.doc)
        const snap = b.run(1)
        expect.soft(snap.mcus[b.dd.id].unmodelled.map(u => u.block), `${pin} operating range`).toContainEqual(expect.stringContaining(warning))
        expect.soft(snap.damage[b.dd.id], `${pin} below VDD + 4 V`).toBeUndefined()
      }
      b.loop.dispose()
    }
    const rails = [["3.3 V", 3.3], ["1.8 V", 1.8], [null, 0]] as const
    for (const [voltage, high] of rail === "VDD" ? [rails[0]] : rails) {
      const { dd, order, word } = await powered(id, { VDD: "3.3 V", VDDA: "3.3 V", ...(voltage ? { [rail]: voltage } : {}) }, (b, chip, gnd) => {
        ;[...pads, ...adjacent].forEach((pin, i) => {
          const load = b.place("resistor", 40, 4 * i, { value: pin === loaded?.pin ? `${loaded.ohms} Ω` : "100 kΩ" })
          b.wire(chip, pin, load, "1")
          b.wire(load, "2", gnd, "GND")
        })
      })
      for (const pin of [...pads, ...adjacent]) {
        const pad = (pin.charCodeAt(1) - 65) * 16 + Number(pin.slice(2))
        const volts = pin === loaded?.pin ? loaded.volts : pads.includes(pin) ? high : 3.3
        const snap = await order(DRIVE, pad)
        expect.soft(await word(bench + 12, 4), `${rail} ${high} V, ${pin}: ordered`).toBe(pad)
        expect.soft(await word(bench + 4, 4), `${rail} ${high} V, ${pin}: applied`).toBe(await word(bench, 4))
        expect.soft(snap.pinVoltage[pinKey(dd.id, pin)], `${rail} ${high} V, ${pin} driven high`).toBeNear(volts, rail === "VDD" ? 0.001 : 0.02)
      }
      await order(LISTEN_PULLED_UP)
      for (const pin of pads) {
        const levels = await word(bench + 16 + 2 * (pin.charCodeAt(1) - 65), 2)
        expect.soft((levels >> Number(pin.slice(2))) & 1, `${rail} ${high} V, ${pin} released to pull-up`).toBe(Number(high > 0 && pin !== loaded?.pin))
      }
    }
  })

  it("use VDDA when VREF+ is bonded to it and follow a separate reference pin (DS11532 pp. 57, 164–165)", async () => {
    for (const [vdda, code] of [["3.3 V", 1551], ["2.5 V", 2048]] as const) {
      const { order, word } = await powered("stm32f405rg", { VDD: "3.3 V", VDDA: vdda, PA0: "1.25 V" })
      await order(MEASURE)
      expect.soft(await word(bench + 4, 4), `VDDA ${vdda}: applied`).toBe(1)
      expect.soft(await word(ANALOG, 2), `VDDA ${vdda}: 1.25 V`).toBeNear(code, 8)
    }
    const b = await powered("stm32f767zi", { VDD: "3.3 V", VDDA: "3.3 V", PA0: "1.25 V" })
    const floating = "VREF+ floating: no ADC/DAC reference"
    const measure = async (label: string, code: number, warning: string | null) => {
      b.loop.setDoc(b.doc)
      const snap = await b.order(MEASURE)
      expect.soft(snap.mcus[b.dd.id].reference, label).toBe(warning)
      expect.soft(await b.word(ANALOG, 2), label).toBeNear(code, 8)
    }
    await measure("open at power-up", 4095, floating)
    const lead = b.wire(b.place("supply", -10, 16, { voltage: "2.5 V" }), "V", b.dd, "VREF+")
    await measure("2.5 V reference", 2048, null)
    disconnect(b.doc, lead)
    await measure("reference removed", 4095, floating)
    b.loop.dispose()
  })
})

/**
 * The board's starting project on the bare chip: VDD/VDDA on +3V3, the board's crystal, if it has one, with
 * 20 pF to ground on PH0/PH1, an LED from +3V3 through 1 kΩ into the board's LED pin, which the
 * firmware toggles. Sampled every 5 ms for 2 s.
 */
describe.each([
  { id: "stm32f407vg", elf: "discovery-running-light", xtal: "8 MHz", pin: "PD12", hclk: 168e6 },
  { id: "stm32f407zg", elf: "e407-blink", xtal: "12 MHz", pin: "PC13", hclk: 168e6 },
  { id: "stm32f405rg", elf: "h405-blink", xtal: "8 MHz", pin: "PC12", hclk: 168e6 },
  { id: "stm32f411ce", elf: "blackpill-blink", xtal: "25 MHz", pin: "PC13", hclk: 100e6 },
  { id: "stm32f401cc", elf: "blackpill-f401cc-blink", xtal: "25 MHz", pin: "PC13", hclk: 84e6 },
  { id: "stm32f401ce", elf: "blackpill-f401ce-blink", xtal: "25 MHz", pin: "PC13", hclk: 84e6 },
  { id: "stm32l476rg", elf: "nucleo-l476rg-blink", xtal: null, pin: "PA5", hclk: 4e6 },
])("STM32 bare chip $id running $elf", ({ id, elf, xtal, pin, hclk }) => {
  it(`runs at ${hclk / 1e6} MHz from ${xtal ? `the ${xtal} crystal` : "its own oscillator"} and blinks an LED on ${pin}`, () => {
    const { doc, place, wire } = builder(GRID)
    const dd = place(id, 0, 0, { firmware: `${elf}.elf`, firmwareData: readFileSync(join(FIRMWARE, "prebuilt", `${elf}.U1.elf`)).toString("base64") })
    const v33 = place("supply", -10, 0, { value: "+3V3", voltage: "3.3 V" })
    const gnd = place("ground", -10, 10)
    wire(v33, "V", dd, "VDD")
    wire(v33, "V", dd, "VDDA")
    wire(dd, "VSS", gnd, "GND")
    wire(dd, "VSSA", gnd, "GND")
    if (xtal) {
      const zq = place("crystal", 30, 0, { value: xtal })
      const c1 = place("capacitor", 34, -4, { value: "20 pF" })
      const c2 = place("capacitor", 34, 4, { value: "20 pF" })
      wire(dd, "PH0", zq, "1")
      wire(dd, "PH1", zq, "2")
      wire(zq, "1", c1, "1")
      wire(zq, "2", c2, "1")
      wire(c1, "2", gnd, "GND")
      wire(c2, "2", gnd, "GND")
    }
    const r = place("resistor", 30, 20, { value: "1 kΩ" })
    const led = place("led", 36, 20, { value: "red" })
    wire(v33, "V", led, "1")
    wire(led, "2", r, "1")
    wire(r, "2", dd, pin)

    const loop = new SimLoop()
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    let onsets = 0
    let was = false
    for (let ms = 5; ms <= 2000; ms += 5) {
      loop.advance(ms)
      const on = !!loop.snapshot()!.parts[partKey(led.id, "LED")]?.on
      if (on && !was) onsets++
      was = on
    }
    expect(loop.snapshot()!.mcus[dd.id]).toMatchObject({ halted: null, sysclk: hclk })
    expect(onsets).toBeGreaterThanOrEqual(2)
  })
})
