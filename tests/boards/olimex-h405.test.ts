import { readFileSync } from "node:fs"
import { join } from "node:path"
import { assert, describe, expect, it } from "vitest"
import { olimexStm32H405 } from "@/schematic/components/olimex-stm32-h405"
import { builder, disconnect } from "@/schematic/builder"
import { pinContacts } from "@/schematic/contacts"
import { getDef } from "@/schematic/registry"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey, type PlacedObject } from "@/schematic/types"
import { Engine } from "@/sim/engine"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { buildNetlist } from "@/sim/netlist"
import { settling } from "../lib/run-bench"
import { coreOn } from "../lib/core-on"
import { EYE_SETTLED } from "../lib/eye"
import { FIRMWARE } from "../lib/firmware"
import { grounded } from "../lib/supply-bench"

/** UM §6.3.1 / §6.3.2, pin 1 to 26. */
const EXT1 = "PA11 PA8 PA12 PA9 3.3V GND PA10 PC10 PC11 PC12 PD2 PB5 PB6 PA6 PB7 PB8 PB9 PA5 PC0 PC1 PB0 PA7 VBAT PC13 RST PB1"
const EXT2 = "VDDA PC2 AGND PA0 3.3V GND PA2 PA1 PC3 PA3 PA4 PC4 PC5 PB10 PB11 PB13 PB12 PB14 PB15 PC6 PC7 PC8 +5V_USB PC9 GND VIN"
const JTAG = "3.3V 3.3V TRST GND TDI GND TMS GND TCK GND RTCK GND TDO GND RST GND NC GND 5V GND"
const pin = (id: string) => olimexStm32H405.pins.find((p) => p.id === id)!

describe("olimex-h405 pins (UM §6.3)", () => {
  it("has EXT1 and EXT2 pin for pin", () => {
    for (const [name, list] of [["EXT1", EXT1], ["EXT2", EXT2]] as const) list.split(" ").forEach((label, i) => expect(pin(`${name}-${i + 1}`).label, `${name}-${i + 1}`).toBe(label))
  })

  // The layout keeps nine cells more than the drawing's 1000 mil between the headers, for the two name tables.
  it("lays the headers out as the dimension drawing does, EXT2 pin 1 above EXT1 pin 25 (UM §6.3)", () => {
    expect(pin("EXT2-3").x - pin("EXT2-1").x).toBe(-1)
    expect(pin("EXT1-3").x - pin("EXT1-1").x).toBe(1)
    expect(pin("EXT2-1").y - pin("EXT2-2").y).toBe(1)
    expect(pin("EXT1-2").y - pin("EXT1-1").y).toBe(1)
    expect((pin("EXT1-1").y + pin("EXT1-2").y) / 2 - (pin("EXT2-1").y + pin("EXT2-2").y) / 2).toBe(10 + 9)
    expect(pin("EXT2-1").x).toBe(pin("EXT1-25").x)
  })

  it("brings PA13–PA15, PB3 and PB4 to JTAG alone, and no header PB2, PC14, PC15, PH0 or PH1", () => {
    const where = (mcu: string) => olimexStm32H405.pins.filter((p) => p.mcu === mcu).map((p) => p.id)
    expect.soft(where("PB4")).toEqual(["JTAG-3"])
    expect.soft(where("PA15")).toEqual(["JTAG-5"])
    expect.soft(where("PA13")).toEqual(["JTAG-7"])
    expect.soft(where("PA14")).toEqual(["JTAG-9"])
    expect.soft(where("PB3")).toEqual(["JTAG-13"])
    for (const p of ["PB2", "PC14", "PC15", "PH0", "PH1"]) expect.soft(where(p), p).toEqual([])
  })

  it("has the 20-pin JTAG header pin for pin as the schematic draws it, not as the UM's table", () => {
    JTAG.split(" ").forEach((label, i) => expect.soft(pin(`JTAG-${i + 1}`).label, `JTAG-${i + 1}`).toBe(label))
  })

  it("carries the F405RG with an 8 MHz and a 32.768 kHz crystal", () => {
    expect(olimexStm32H405.chip).toBe("stm32f405rg") // STM32F405RGT6 (UM §1.1)
    expect(olimexStm32H405.mcuClocks).toMatchObject({ hse: { hz: 8e6, kind: "crystal" }, lse: { hz: 32768, kind: "crystal" } })
  })
})

const { place, wire, doc } = builder(GRID)
const u = place("olimex-stm32-h405", 0, 0)
grounded({ place, wire }, u)
const loop = new SimLoop()
const failures: string[] = []
loop.onFailure = (f) => failures.push(`${f.ref}: ${f.damage.reason}`)
const settle = settling(loop, doc)
const v = (snap: Snapshot, o: PlacedObject, id: string) => snap.pinVoltage[pinKey(o.id, id)]!
const lit = (snap: Snapshot, id: string) => !!snap.parts[partKey(u.id, id)]?.on

describe("olimex-h405 without firmware", () => {
  it("powers 3.3V from USB through D1 and the LM1117, with PWR lit and STAT dark", () => {
    const snap = settle()
    expect.soft(v(snap, u, "EXT2-23"), "+5V_USB").toBeNearRel(5, 0.01)
    expect.soft(v(snap, u, "EXT1-5"), "3.3V = 1.25 V × (1 + 390/240) + 60 µA × 390 Ω").toBeNearRel(3.305, 0.005)
    expect.soft(v(snap, u, "EXT2-26"), "VIN = 5 V less one 1N5819").toBeGreaterThan(4.75)
    expect.soft(v(snap, u, "EXT2-1"), "VDDA").toBeNearRel(v(snap, u, "EXT1-5"), 0.001)
    expect.soft(v(snap, u, "EXT1-23"), "VBAT jumpered to 3.3V").toBeNearRel(v(snap, u, "EXT1-5"), 0.001)
    expect.soft(lit(snap, "PWR"), "PWR").toBe(true)
    expect.soft(lit(snap, "STAT"), "STAT dark: PC12 floats").toBe(false)
    expect.soft(failures).toEqual([])
  })

  it("lights STAT when PC12 is pulled low", () => {
    const ls = place("logic-state", 10, 20)
    const w = wire(ls, "OUT", u, "EXT1-10")
    doc.parts[partKey(ls.id, "S")] = { on: false }
    expect(lit(settle(), "STAT")).toBe(true)
    doc.objects.splice(doc.objects.indexOf(ls), 1)
    disconnect(doc, w)
  })

  it("reads BUT on PA0 high through 10 kΩ, low when pressed; RESET pulls RST down", () => {
    let snap = settle()
    expect.soft(v(snap, u, "EXT2-4"), "PA0 released").toBeNearRel(v(snap, u, "EXT1-5"), 0.01)
    doc.parts[partKey(u.id, "BUT")] = { pressed: true }
    snap = settle()
    expect.soft(v(snap, u, "EXT2-4"), "PA0 pressed").toBeNear(0, 0.01)
    doc.parts[partKey(u.id, "BUT")] = { pressed: false }
    doc.parts[partKey(u.id, "RESET")] = { pressed: true }
    expect.soft(v(settle(), u, "EXT1-25"), "RST held").toBeNear(0, 0.01)
    doc.parts[partKey(u.id, "RESET")] = { pressed: false }
  })

  it("senses VBUS on PC4 through 15 kΩ / 22 kΩ, not on PA9", () => {
    const snap = settle()
    expect.soft(v(snap, u, "EXT2-12"), "PC4 = 5 V × 22/37").toBeNearRel((5 * 22) / 37, 0.02)
    doc.parts[partKey(u.id, "USB")] = { on: false }
    const off = settle()
    expect.soft(v(off, u, "EXT2-12"), "PC4 without USB: what C2 still holds on VIN leaks back through D1 into the divider, far below VIL").toBeLessThan(0.5)
    expect.soft(v(off, u, "EXT1-5"), "3.3V without USB").toBeLessThan(0.1)
    doc.parts[partKey(u.id, "USB")] = { on: true }
  })
})

describe("olimex-h405 circuits", () => {
  it("clamps PC11 near 0.65 V through R27 into Q3's base: an input there reads low", () => {
    const snap = settle()
    expect.soft(v(snap, u, "EXT1-9"), "PC11 left open").toBeGreaterThan(0.5)
    expect.soft(v(snap, u, "EXT1-9"), "PC11 left open").toBeLessThan(0.8)
  })

  it("switches 1.5 kΩ onto D+ only while PC11 is low", () => {
    expect.soft(v(settle(), u, "EXT1-3"), "DISC open: Q3 on, Q4 off").toBeLessThan(0.1)
    const ls = place("logic-state", 10, 20)
    const w = wire(ls, "OUT", u, "EXT1-9")
    doc.parts[partKey(ls.id, "S")] = { on: false }
    const pulled = v(settle(), u, "EXT1-3")
    expect.soft(pulled, "DISC low: Q4 follows its 3.84 V base, 1.5 kΩ against the host's 15 kΩ").toBeGreaterThan(2.5)
    expect.soft(pulled).toBeLessThan(3.3)
    doc.objects.splice(doc.objects.indexOf(ls), 1)
    disconnect(doc, w)
  })

  it("ties JTAG 1 and 2 to 3.3 V, 15 to RST and the even pins to GND, and pulls 11, 17 and 19 down", () => {
    const snap = settle()
    for (const n of [1, 2]) expect.soft(v(snap, u, `JTAG-${n}`), `JTAG-${n}`).toBeNearRel(v(snap, u, "EXT1-5"), 0.001)
    for (const n of [4, 6, 8, 10, 12, 14, 16, 18, 20, 11, 17]) expect.soft(v(snap, u, `JTAG-${n}`), `JTAG-${n}`).toBeNear(0, 0.01)
    expect.soft(v(snap, u, "JTAG-19"), "JTAG-19: R3 47 kΩ against D2's reverse leakage, onsemi's typical 1N5819 (Fig. 9) about 36 µA at 3 V reverse: 1.72 V").toBeNear(1.72, 0.15)
    for (const n of [3, 5, 7, 9, 13]) expect.soft(v(snap, u, `JTAG-${n}`), `JTAG-${n} pulled up`).toBeGreaterThan(3)
    expect.soft(v(snap, u, "JTAG-15"), "RST").toBeNearRel(v(snap, u, "EXT1-25"), 0.001)
  })

  it("runs from a debugger's 5 V on JTAG pin 19 through D2 with USB unplugged", () => {
    doc.parts[partKey(u.id, "USB")] = { on: false }
    const supply = place("dc-source", 80, 0, { value: "5 V" })
    const gnd = place("ground", 80, 10)
    const wires = [wire(supply, "+", u, "JTAG-19"), wire(supply, "-", gnd, "GND"), wire(gnd, "GND", u, "JTAG-20")]
    const snap = settle()
    expect.soft(v(snap, u, "EXT2-26"), "VIN = 5 V less D2").toBeGreaterThan(4.6)
    expect.soft(v(snap, u, "EXT1-5"), "3.3V").toBeNearRel(3.305, 0.01)
    expect.soft(v(snap, u, "EXT2-23"), "+5V_USB stays off: D1 blocks, all but its leakage").toBeLessThan(0.5)
    for (const o of [supply, gnd]) doc.objects.splice(doc.objects.indexOf(o), 1)
    disconnect(doc, ...wires)
    doc.parts[partKey(u.id, "USB")] = { on: true }
  })

  it("runs from a debugger's 3.3 V on JTAG pins 1–2 without USB (UM §5.3), nothing going back into VIN", { tags: ["slow"] }, () => {
    doc.parts[partKey(u.id, "USB")] = { on: false }
    const supply = place("dc-source", 80, 0, { value: "3.3 V" })
    const gnd = place("ground", 80, 10)
    const wires = [wire(supply, "+", u, "JTAG-1"), wire(supply, "-", gnd, "GND"), wire(gnd, "GND", u, "JTAG-4")]
    const snap = settle(1.5)
    expect.soft(v(snap, u, "EXT1-5"), "3.3V rail from the debugger").toBeNearRel(3.3, 0.005)
    expect.soft(v(snap, u, "JTAG-2"), "JTAG-2 on the same rail").toBeNearRel(3.3, 0.005)
    expect.soft(lit(snap, "PWR"), "PWR lit").toBe(true)
    expect.soft(v(snap, u, "EXT2-26"), "VIN, left at 4.7 V on C2 by the USB just unplugged, leaks away and is not held up from the rail: the LM1117 does not conduct backwards").toBeLessThan(3.3)
    expect.soft(failures, "nothing damaged").toEqual([])
    for (const o of [supply, gnd]) doc.objects.splice(doc.objects.indexOf(o), 1)
    disconnect(doc, ...wires)
    doc.parts[partKey(u.id, "USB")] = { on: true }
  })

  function fromVin(volts: number) {
    const b = builder(GRID)
    const board = b.place("olimex-stm32-h405", 0, 0)
    b.doc.parts[partKey(board.id, "USB")] = { on: false }
    const supply = b.place("dc-source", 80, 0, { value: `${volts} V` })
    const gnd = b.place("ground", 80, 10)
    b.wire(supply, "+", board, "EXT2-26")
    b.wire(supply, "-", gnd, "GND")
    b.wire(gnd, "GND", board, "EXT2-25")
    const sim = new SimLoop()
    sim.setDoc(b.doc)
    sim.setParts(b.doc.parts)
    sim.setRunning(true)
    let t = 0
    while (t < EYE_SETTLED * 1000) sim.advance((t += 20))
    const snap = sim.snapshot()!
    const damage = snap.damage[board.id]
    return { rail: snap.pinVoltage[pinKey(board.id, "EXT1-5")]!, pwr: !!snap.parts[partKey(board.id, "PWR")]?.on, damage: damage?.reason, also: damage?.also?.map((d) => d.reason) ?? [], fatal: damage?.fatal }
  }

  it("runs from +5 V on EXT2 #26 and GND on #25 with USB out (UM §3.3): 3.3 V, PWR lit", () => {
    const got = fromVin(5)
    expect.soft(got.rail, "3.3V").toBeNearRel(3.305, 0.01)
    expect.soft(got.pwr, "PWR").toBe(true)
    expect.soft(got.damage, "nothing damaged").toBeUndefined()
  })

  it("follows VIN less the LM1117's dropout below regulation: 1.1 V at light load (TI LM1117 §7.5)", () => {
    const got = fromVin(4.2)
    expect.soft(got.rail, "4.2 V − about 1.09 V").toBeNear(4.2 - 1.09, 0.03)
  })

  it("takes 15 V on VIN, and at 24 V loses the LM1117 (TI §7.1) and C2 (KEMET T491) but nothing else", () => {
    const fine = fromVin(15)
    expect.soft(fine.damage, "15 V: the recommended maximum").toBeUndefined()
    expect.soft(fine.rail, "still 3.3 V").toBeNearRel(3.305, 0.01)
    const burnt = fromVin(24)
    expect.soft(burnt.damage, "24 V: the regulator fails").toMatch(/^voltage 2\d\.\d+ V exceeds the 20\.00 V rating$/)
    expect.soft(burnt.also, "and C2 shorts past the 1.32 × 16 V its surge test allows").toEqual([expect.stringMatching(/^surge voltage 2\d\.\d+ V exceeds the 21\.12 V rating$/)])
    expect.soft(burnt.fatal, "neither takes the board's other parts with it").toBe(false)
    expect.soft(burnt.rail, "the rail goes dead").toBeLessThan(0.5)
  })

  function coinCellOnVbat(vbatBridge: "closed" | "open") {
    const b = builder(GRID)
    const board = b.place("olimex-stm32-h405", 0, 0, { vbat: vbatBridge })
    const cell = b.place("battery", 80, 0, { chem: "li-mno2", capacity: "0.22 Ah" })
    const gnd = b.place("ground", 80, 10)
    const lead = b.wire(cell, "+", board, "EXT1-23")
    b.wire(cell, "-", gnd, "GND")
    b.wire(gnd, "GND", board, "EXT1-6")
    const sim = new SimLoop()
    sim.setDoc(b.doc)
    sim.setParts(b.doc.parts)
    sim.setRunning(true)
    let t = 0
    while (t < EYE_SETTLED * 1000) sim.advance((t += 20))
    const snap = sim.snapshot()!
    return { vbat: snap.pinVoltage[pinKey(board.id, "EXT1-23")]!, amps: Math.abs(snap.wireCurrent[lead.id] ?? 0), damage: snap.damage[board.id]?.reason }
  }

  // The backup domain runs from VDD while it is up (RM0090 §5.1.2).
  it("a CR2032 on EXT1 #23 with the VBAT bridge open gives nothing while VDD is up (UM §6.4.3)", () => {
    const got = coinCellOnVbat("open")
    expect.soft(got.vbat, "VBAT at the fresh cell's rest voltage, a little over its 3 V nominal").toBeNear(3.25, 0.1)
    expect.soft(got.amps, "no current while VDD is up").toBeLessThan(1e-9)
  })

  it("a CR2032 with the VBAT bridge closed is charged by the 3.3 V rail, which it cannot take (UM §6.4.3)", () => {
    const got = coinCellOnVbat("closed")
    expect.soft(got.vbat, "VBAT held at the rail").toBeNear(3.3, 0.05)
    expect.soft(got.amps, "about a milliamp into the cell").toBeGreaterThan(0.5e-3)
  })

  const RCC_APB1ENR = 0x40023840
  const PWREN = 1 << 28
  const PWR_CR = 0x40007000
  const DBP = 1 << 8
  const RCC_BDCR = 0x40023870
  const LSEON = 1
  const LSERDY = 2
  const RTCSEL_LSE = 1 << 8
  const RTCEN = 1 << 15
  const RTC = { TR: 0x40002800, CR: 0x40002808, ISR: 0x4000280c, WPR: 0x40002824, BKP0R: 0x40002850 }
  const INIT = 1 << 7
  const INITF = 1 << 6
  const BYPSHAD = 1 << 5
  const SENTINEL = 0xc0ffee42
  const OUTAGE_S = 3
  const bcd = (v: number) => (v & 0xf) + 10 * (v >>> 4)
  const secondsOf = (tr: number) => bcd((tr >>> 16) & 0x3f) * 3600 + bcd((tr >>> 8) & 0x7f) * 60 + bcd(tr & 0x7f)

  /** The backup domain set up, the USB out for three seconds, and what is left of it afterwards. */
  function throughOutage(cell: boolean) {
    const b = builder(GRID)
    const board = b.place("olimex-stm32-h405", 0, 0, { vbat: "open" })
    board.props = { ...board.props, firmwareData: readFileSync(join(FIRMWARE, "prebuilt", "h405-blink.U1.elf")).toString("base64") }
    let lead: { id: string } | undefined
    if (cell) {
      const bat = b.place("battery", 80, 0, { chem: "li-mno2", capacity: "0.22 Ah" })
      const gnd = b.place("ground", 80, 10)
      lead = b.wire(bat, "+", board, "EXT1-23")
      b.wire(bat, "-", gnd, "GND")
      b.wire(gnd, "GND", board, "EXT1-6")
    }
    const sim = new SimLoop()
    sim.setDoc(b.doc)
    const usb = (on: boolean) => {
      b.doc.parts[partKey(board.id, "USB")] = { on }
      sim.setParts(b.doc.parts)
    }
    usb(true)
    sim.setRunning(true)
    let t = 0
    const run = (ms: number) => {
      const end = t + ms
      while (t < end) sim.advance((t += 5))
    }
    const bus = () => coreOn(sim, board.id).bus
    const r = (a: number) => bus().read(a, 4) >>> 0
    const w = (a: number, v: number) => bus().write(a, v >>> 0, 4)
    const until = (done: () => boolean, ms: number) => {
      for (let waited = 0; !done() && waited < ms; waited += 5) run(5)
      return done()
    }

    run(200)
    w(RCC_APB1ENR, r(RCC_APB1ENR) | PWREN)
    w(PWR_CR, r(PWR_CR) | DBP)
    w(RCC_BDCR, LSEON)
    expect(until(() => (r(RCC_BDCR) & LSERDY) !== 0, 3000), "LSE ready").toBe(true)
    w(RCC_BDCR, LSEON | RTCSEL_LSE | RTCEN)
    w(RTC.WPR, 0xca)
    w(RTC.WPR, 0x53)
    w(RTC.ISR, INIT)
    expect(until(() => (r(RTC.ISR) & INITF) !== 0, 100), "INITF").toBe(true)
    w(RTC.TR, 0)
    w(RTC.CR, BYPSHAD)
    w(RTC.ISR, 0)
    w(RTC.BKP0R, SENTINEL)
    run(1000)
    const before = secondsOf(r(RTC.TR))

    usb(false)
    run(OUTAGE_S * 1000 - 500)
    sim.snapshot()
    run(500)
    const out = sim.snapshot()!
    const cellAmps = Math.abs((lead && out.wireCurrent[lead.id]) ?? 0)
    const vbat = out.pinVoltage[pinKey(board.id, "EXT1-23")]!
    usb(true)
    run(200)
    const { running, backupKept } = sim.snapshot()!.mcus[board.id]!
    w(RCC_APB1ENR, r(RCC_APB1ENR) | PWREN)
    return { running, backupKept, sentinel: r(RTC.BKP0R), bdcr: r(RCC_BDCR) & (RTCSEL_LSE | RTCEN | LSEON), tr: r(RTC.TR), before, vbat, cellAmps }
  }

  it("a CR2032 on VBAT keeps the backup registers and the clock going through 3 s without USB", { tags: ["slow"] }, () => {
    const after = throughOutage(true)
    expect.soft(after).toMatchObject({ running: true, backupKept: true, sentinel: SENTINEL, bdcr: RTCSEL_LSE | RTCEN | LSEON })
    const table25 = 0.73e-6 + ((after.vbat - 2.4) / 0.9) * (0.96e-6 - 0.73e-6)
    expect.soft(after.cellAmps, `the cell's current at ${after.vbat.toFixed(2)} V: DS8626 Table 25, LSE and RTC on, backup SRAM off`).toBeNearRel(table25, 0.01)
    expect.soft(secondsOf(after.tr) - after.before, "seconds counted across the outage and the 0.2 s after it").toBeNear(OUTAGE_S + 0.2, 1)
  })

  it("nothing on VBAT loses the backup registers and the clock in 3 s without USB", { tags: ["slow"] }, () => {
    expect(throughOutage(false)).toMatchObject({ running: true, backupKept: false, sentinel: 0, bdcr: 0, tr: 0 })
  })

  // 3 % of its capacity forced in: the battery model's limit for a primary cell.
  it("a CR2032 left charging vents within hours, and the board survives", { tags: ["slow"] }, () => {
    const b = builder(GRID)
    const board = b.place("olimex-stm32-h405", 0, 0, { vbat: "closed" })
    b.doc.parts[partKey(board.id, "USB")] = { on: true }
    const cell = b.place("battery", 80, 0, { chem: "li-mno2", capacity: "0.22 Ah" })
    const gnd = b.place("ground", 80, 10)
    b.wire(cell, "+", board, "EXT1-23")
    b.wire(cell, "-", gnd, "GND")
    b.wire(gnd, "GND", board, "EXT1-6")
    const engine = new Engine(buildNetlist(b.doc))
    const parts = (key: string) => b.doc.parts[key] ?? {}
    let seconds = 0
    while (!engine.failures.length && seconds < 48 * 3600) {
      engine.step(1, parts)
      seconds++
    }
    const failure = engine.failures[0]
    expect.soft(failure?.object, "the cell, not the board").toBe(cell.id)
    expect.soft(failure?.damage.reason, "vented").toMatch(/a primary cell, it vented$/)
    expect.soft(seconds / 3600, "hours to 3 % of 220 mAh at about a milliamp").toBeGreaterThan(2)
    expect.soft(seconds / 3600, "hours").toBeLessThan(24)
  })

  it("opens the USBP_E bridge: PC4 loses VBUS, the board stays powered", () => {
    doc.parts[partKey(u.id, "USBP_E")] = { on: false }
    const snap = settle()
    expect.soft(v(snap, u, "EXT2-12"), "PC4, cut off the 2.97 V divider and left floating").toBeLessThan(0.5)
    expect.soft(v(snap, u, "EXT1-5"), "3.3V").toBeNearRel(3.305, 0.01)
    doc.parts[partKey(u.id, "USBP_E")] = { on: true }
  })

  it("cuts the bottom bridges: VBAT off 3.3 V, STAT off PC12, and R-T joins TRST to RST", () => {
    u.props = { ...u.props, vbat: "open", lede: "open", rt: "closed" }
    const ls = place("logic-state", 10, 20)
    const w = wire(ls, "OUT", u, "EXT1-10")
    doc.parts[partKey(ls.id, "S")] = { on: false }
    doc.parts[partKey(u.id, "RESET")] = { pressed: true }
    const snap = settle()
    expect.soft(v(snap, u, "EXT1-23"), "VBAT").toBeLessThan(1)
    expect.soft(lit(snap, "STAT"), "STAT with LED_E cut").toBe(false)
    expect.soft(v(snap, u, "JTAG-3"), "TRST follows RST through R-T").toBeLessThan(0.5)
    doc.parts[partKey(u.id, "RESET")] = { pressed: false }
    doc.objects.splice(doc.objects.indexOf(ls), 1)
    disconnect(doc, w)
    u.props = { ...u.props, vbat: "closed", lede: "closed", rt: "open" }
  })
})

describe("olimex-h405 JTAG 11 and 17, 10 kΩ to GND (R24 and R2, Rev. C schematic)", () => {
  it("matches each 10k→GND caption to a single fixed resistor on the simulated net", () => {
    const b = builder(GRID)
    const board = b.place("olimex-stm32-h405", 0, 0)
    const net = buildNetlist(b.doc)
    for (const id of ["JTAG-11", "JTAG-17"]) {
      expect.soft(pin(id).secondaryLabel, id).toBe("10k→GND")
      expect.soft(pin(id).mcu, id).toBeUndefined()
      const node = net.pinNet.get(pinKey(board.id, id))
      expect.soft(node, id).toBeGreaterThanOrEqual(0)
      const connected = net.elements.filter(el => el.keys.some(key => net.nodeNet.get(key) === node))
      expect.soft(connected, id).toMatchObject([{ kind: "R", value: 10_000, live: undefined, ptc: undefined }])
      const [resistor] = connected
      assert(resistor.kind === "R")
      expect.soft(new Set([resistor.a, resistor.b]), id).toEqual(new Set([node, net.pinNet.get(pinKey(board.id, "EXT1-6"))]))
    }
  })

  function divider(pin: string, by: "contact" | "wire") {
    const b = builder(GRID)
    const board = b.place("olimex-stm32-h405", 0, 0)
    b.doc.parts[partKey(board.id, "USB")] = { on: false }
    const target = olimexStm32H405.pins.find((p) => p.id === pin)!
    const one = getDef("resistor")!.pins.find((p) => p.id === "1")!
    const r = by === "contact" ? b.place("resistor", target.x - one.x, target.y - one.y, { value: "10 kΩ" }) : b.place("resistor", 60, 0, { value: "10 kΩ" })
    if (by === "wire") b.wire(r, "1", board, pin)
    const supply = b.place("dc-source", 70, 10, { value: "3.3 V" })
    const gnd = b.place("ground", 70, 20)
    b.wire(supply, "+", r, "2")
    b.wire(supply, "-", gnd, "GND")
    b.wire(gnd, "GND", board, "EXT1-6")
    const touching = [...pinContacts(b.doc.objects, GRID).groups.keys()].includes(pinKey(board.id, pin))
    const sim = new SimLoop()
    sim.setDoc(b.doc)
    sim.setParts(b.doc.parts)
    sim.setRunning(true)
    let t = 0
    while (t < EYE_SETTLED * 1000) sim.advance((t += 20))
    return { touching, volts: sim.snapshot()!.pinVoltage[pinKey(board.id, pin)]! }
  }
  it("take a resistor's pin set on them, and halve 3.3 V through 10 kΩ as a wire to them does", () => {
    for (const pin of ["JTAG-11", "JTAG-17"]) {
      const contact = divider(pin, "contact")
      const wired = divider(pin, "wire")
      expect.soft(contact.touching, `${pin} in contact`).toBe(true)
      expect.soft(contact.volts, `${pin} by contact: 3.3 V × 10k / (10k + 10k)`).toBeNearRel(1.65, 0.01)
      expect.soft(wired.volts, `${pin} by wire, the same`).toBeNearRel(contact.volts, 0.001)
    }
  })
})
