import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { STM32L476RG } from "@/mcu/chip"
import { Stm32 } from "@/mcu/stm32f429"
import { readProjectFile } from "@/project/project-store"
import type { Circuit, Part } from "@/schematic/code/circuit"
import { bench } from "@/schematic/code/draw"
import { nucleoL476rg } from "@/schematic/components/nucleo-l476rg"
import { GRID } from "@/schematic/grid"
import { partKey, pinKey, type PartState, type PlacedObject, type Schematic } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { wiresOverBoards } from "../lib/board-clearance"
import { EYE_SETTLED } from "../lib/eye"
import { FIRMWARE } from "../lib/firmware"
import { registerScript, type RegisterWrite } from "../lib/register-script"

type Board = Part<"nucleo-l476rg">
type BoardPin = Parameters<Board["pin"]>[0]
type States = Record<string, PartState>

const off = { on: false }
const on = { on: true }
const SETTLED_MS = EYE_SETTLED * 1000 + 10

function running(doc: Schematic, board: PlacedObject) {
  const loop = new SimLoop()
  const failures: string[] = []
  loop.onFailure = (failure) => failures.push(failure.damage.reason)
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  let time = 0
  loop.advance(time)
  const run = (ms: number, step = 5) => {
    for (const end = time + ms; time < end; ) loop.advance(time = Math.min(end, time + step))
  }
  const snapshot = () => loop.snapshot()!
  const part = (id: string) => snapshot().parts[partKey(board.id, id)]
  return {
    loop, run, snapshot, failures,
    volts: (pin: string) => snapshot().pinVoltage[pinKey(board.id, pin)] ?? 0,
    lit: (id: string) => !!part(id)?.on,
    level: (id: string) => part(id)?.level ?? 0,
    mcu: () => snapshot().mcus[board.id],
    amps: (object: PlacedObject) => Math.abs(snapshot().readings.find((reading) => reading.object === object.id)!.current),
    set: (states: States) => {
      for (const [id, state] of Object.entries(states)) doc.parts[partKey(board.id, id)] = state
      loop.setParts(doc.parts)
    },
  }
}

type Bench = { props?: Record<string, string>; states?: States; firmware?: Buffer; ms?: number }

function drawBench<T>(states: States, wiring: (c: Circuit, board: Board) => T) {
  return bench("nucleo-l476rg bench", (c) => {
    const board = c.part("nucleo-l476rg", { ref: "U1", at: [0, 0], states })
    return { board, wired: wiring(c, board) }
  }, GRID)
}

function startBench<T>({ doc, parts }: ReturnType<typeof drawBench<T>>, { props = {}, firmware, ms = 60 }: Bench) {
  const { board, wired } = parts as { board: PlacedObject; wired: { [K in keyof T]: PlacedObject } }
  Object.assign(board.props!, props, firmware && { firmware: "bench.elf", firmwareData: firmware.toString("base64") })
  const started = running(doc, board)
  started.run(ms)
  return { ...started, wired }
}

function onBench<T>(settings: Bench, wiring: (c: Circuit, board: Board) => T) {
  return startBench(drawBench(settings.states ?? {}, wiring), settings)
}

const RCC_AHB2ENR = 0x4002104c
const GPIO = { MODER: 0x00, PUPDR: 0x0c, ODR: 0x14 }
const register = (port: string, name: keyof typeof GPIO) => 0x48000000 + (port.charCodeAt(0) - 65) * 0x400 + GPIO[name]
const everyPortClocked: RegisterWrite = [RCC_AHB2ENR, 0x8f]
const sixteen = (port: string) => Array.from({ length: 16 }, (_, bit) => `P${port}${bit}`)
const IO_PINS = [...sixteen("A"), ...sixteen("B"), ...sixteen("C"), "PD2", "PH0", "PH1"]

function outputs(isHigh: (pin: string) => boolean, inputs: readonly string[]): Buffer {
  const ports = [...new Set(IO_PINS.map((pin) => pin[1]))]
  const of = (port: string) => IO_PINS.filter((pin) => pin[1] === port && !inputs.includes(pin)).map((pin) => [pin, Number(pin.slice(2))] as const)
  return registerScript([everyPortClocked, ...ports.flatMap((port): RegisterWrite[] => [
    [register(port, "ODR"), of(port).reduce((bits, [pin, bit]) => bits | (isHigh(pin) ? 1 << bit : 0), 0)],
    [register(port, "MODER"), of(port).reduce((bits, [, bit]) => bits + 4 ** bit, 0)],
  ])])
}

const wirable = nucleoL476rg.pins.filter(({ kind }) => kind !== "nc").map(({ id }) => id as BoardPin)

function drawProbes() {
  return drawBench({}, (c, board) => {
    const ground = c.ground(60, 90)
    wirable.forEach((id, i) => {
      const probe = c.part("resistor", { ref: `R${i + 1}`, at: [60 + 6 * (i % 10), 4 * Math.floor(i / 10)], props: { value: "1M" } })
      c.wire(board.pin(id), probe.pin("1"))
      c.wire(probe.pin("2"), ground)
    })
    return {}
  })
}

let probes: ReturnType<typeof drawProbes> | undefined

function pinsReachedBy(props: Record<string, string> = {}, inputs: readonly string[] = ["PA3"]): Map<string, string> {
  const codes = new Map<string, number>()
  for (let bit = 0; bit < 6; bit++) {
    const firmware = outputs((pin) => !!((IO_PINS.indexOf(pin) + 1) >> bit & 1), inputs)
    const { volts, failures } = startBench(structuredClone(probes ??= drawProbes()), { props, firmware })
    expect(failures, `bit ${bit}`).toEqual([])
    for (const id of wirable) codes.set(id, (codes.get(id) ?? 0) | (volts(id) > 1.65 ? 1 << bit : 0))
  }
  return new Map([...codes].flatMap(([id, code]) => (IO_PINS[code - 1] ? [[id, IO_PINS[code - 1]]] : [])))
}

const UM1724_HEADERS: Record<string, string> = {
  CN7: "PC10 PC11 PC12 PD2 VDD E5V BOOT0 GND - - - IOREF PA13 RESET PA14 +3.3V PA15 +5V GND GND PB7 GND PC13 VIN PC14 - PC15 PA0 PH0 PA1 PH1 PA4 VBAT PB0 PC2 PC1 PC3 PC0",
  CN10: "PC9 PC8 PB8 PC6 PB9 PC5 AVDD U5V GND - PA5 PA12 PA6 PA11 PA7 PB12 PB6 PB11 PC7 GND PA9 PB2 PA8 PB1 PB10 PB15 PB4 PB14 PB5 PB13 PB3 AGND PA10 PC4 PA2 - PA3 -",
  CN5: "PA9 PC7 PB6 PA7 PA6 PA5 GND AVDD PB9 PB8",
  CN6: "- IOREF RESET +3.3V +5V GND GND VIN",
  CN8: "PA0 PA1 PA4 PB0 PC1 PC0",
  CN9: "PA3 PA2 PA10 PB3 PB5 PB4 PB10 PA8",
}
const listed = Object.entries(UM1724_HEADERS).flatMap(([header, names]) => names.split(" ").map((name, i) => [`${header}-${i + 1}`, name] as const))
const OPEN_AS_SHIPPED = ["CN7-25", "CN7-27", "CN10-35", "CN10-37", "CN9-1", "CN9-2"]
const isIoPin = (name: string) => IO_PINS.includes(name)

describe("the headers of the Nucleo-L476RG carry the pins of UM1724 Rev 17, Table 23 (pp. 53–54) and Table 32 (p. 62)", () => {
  it("as shipped each header pin follows its STM32 pin, but PC14, PC15, PA2 and PA3 stay behind the open SB49, SB48, SB63 and SB62 (Table 10, pp. 27–28)", { tags: ["slow"] }, () => {
    const reached = pinsReachedBy()
    for (const [pin, name] of listed) expect.soft(reached.get(pin), `${pin} ${name}`).toBe(isIoPin(name) && !OPEN_AS_SHIPPED.includes(pin) ? name : undefined)
    expect.soft(reached.get("VCP-TX"), "the ST-LINK listens to PA2 through SB13").toBe("PA2")
  })

  it("SB62 and SB63 closed with SB13 and SB14 open give PA3 and PA2 to D0 and D1 and free the ST-LINK (Table 10, p. 28)", { tags: ["slow"] }, () => {
    const reached = pinsReachedBy({ sb13: "open", sb62: "closed" }, [])
    expect.soft(["CN9-1", "CN9-2", "CN10-35", "CN10-37"].map((pin) => reached.get(pin))).toEqual(["PA3", "PA2", "PA2", "PA3"])
    expect.soft(["VCP-TX", "VCP-RX"].map((pin) => reached.get(pin))).toEqual([undefined, undefined])
  })

  it("SB46 and SB52 closed with SB56 and SB51 open give PB9 and PB8 to A4 and A5 (Table 10, p. 27)", { tags: ["slow"] }, () => {
    const reached = pinsReachedBy({ a4a5: "i2c" })
    expect.soft(["CN8-5", "CN7-36", "CN8-6", "CN7-38"].map((pin) => reached.get(pin))).toEqual(["PB9", "PB9", "PB8", "PB8"])
  })
})

const D4_DROP = 0.24
const LD1117_DROPOUT = 1

type Rails = Partial<Record<"U5V" | "E5V" | "+5V" | "+3.3V" | "VDD" | "VBAT" | "AVDD", number>>
type PowerCase = { name: string; props?: Record<string, string>; states?: States; feed?: [pin: BoardPin, volts: number]; rails: Rails; LD3: boolean }
const onUsb: Rails = { U5V: 5, E5V: 0, "+5V": 5, "+3.3V": 3.3, VDD: 3.3, VBAT: 3.3, AVDD: 3.3 }
const fromOutside = { USB: off, JP5: off }
const powerCases: PowerCase[] = [
  { name: "as shipped, on CN1 (Table 8, p. 22)", rails: onUsb, LD3: true },
  { name: "SB1 closed bridges T2 and changes nothing on a cable that gives 5 V (Table 10, p. 27)", states: { SB1: on }, rails: onUsb, LD3: true },
  { name: "JP5 on E5V leaves the board dark on the cable alone (Table 8, p. 22)", states: { JP5: off }, rails: { U5V: 5, "+5V": 0, "+3.3V": 0, VDD: 0 }, LD3: false },
  { name: "VIN at 9 V with JP5 on E5V: 5 V of U3 less D4 (§7.5.2, p. 22; schematic sheet 2)", states: fromOutside, feed: ["CN6-8", 9], rails: { E5V: 5 - D4_DROP, "+5V": 5 - D4_DROP, "+3.3V": 3.3, VDD: 3.3 }, LD3: true },
  { name: "VIN at 5.5 V, under its 7 V: U3 gives VIN less its 1 V dropout (LD1117 Table 7)", states: fromOutside, feed: ["CN7-24", 5.5], rails: { E5V: 5.5 - LD1117_DROPOUT - D4_DROP, "+3.3V": 3.3 }, LD3: true },
  { name: "VIN does not reach +5V while JP5 stands on U5V (Table 8, p. 22)", states: { USB: off }, feed: ["CN6-8", 9], rails: { E5V: 5 - D4_DROP, "+5V": 0, "+3.3V": 0 }, LD3: false },
  { name: "5 V on E5V, past D4 (Table 7, p. 22; schematic sheet 2)", states: fromOutside, feed: ["CN7-6", 5], rails: { E5V: 5, "+5V": 5, "+3.3V": 3.3, VDD: 3.3 }, LD3: true },
  { name: "3.3 V on +3.3V with SB2 open (Table 9, p. 23)", states: { USB: off, SB2: off }, feed: ["CN6-4", 3.3], rails: { "+5V": 0, "+3.3V": 3.3, VDD: 3.3, AVDD: 3.3 }, LD3: false },
  { name: "SB2 open cuts U4 off +3.3V (Table 10, p. 27)", states: { SB2: off }, rails: { "+5V": 5, "+3.3V": 0, VDD: 0 }, LD3: true },
  { name: "JP6 off cuts the MCU alone (§7.8, p. 24)", states: { JP6: off }, rails: { "+3.3V": 3.3, VDD: 0, VBAT: 0, AVDD: 0 }, LD3: true },
  { name: "SB45 open cuts VBAT (Table 10, p. 28)", props: { sb45: "open" }, rails: { VDD: 3.3, VBAT: 0, AVDD: 3.3 }, LD3: true },
  { name: "SB57 open cuts AVDD (Table 10, p. 28)", props: { sb57: "open" }, rails: { VDD: 3.3, VBAT: 3.3, AVDD: 0 }, LD3: true },
]
const railPins = (rail: string) => listed.filter(([, name]) => name === rail).map(([pin]) => pin)
const toleranceOf = (volts: number) => (volts === 0 ? 0.5 : 0.1)

describe("the power tree of the Nucleo-L476RG (UM1724 Rev 17 §7.5–7.8, MB1136 C-05 schematic)", () => {
  it.each(powerCases)("$name", ({ props, states, feed, rails, LD3 }) => {
    const { volts, lit, failures } = onBench({ props, states, ms: SETTLED_MS }, (c, board) => {
      if (feed) c.wire(c.supply(-4, 10, feed[1]), board.pin(feed[0]), [{ y: c.cell(board.pin(feed[0]))[1] }])
      return {}
    })
    for (const [rail, want] of Object.entries(rails)) for (const pin of railPins(rail)) expect.soft(volts(pin), `${rail} on ${pin}`).toBeNear(want, toleranceOf(want))
    expect.soft(lit("LD3"), "LD3 shows +5V").toBe(LD3)
    expect.soft(failures).toEqual([])
  })

  it("IOREF is +3.3V, every GND and AGND pin is ground, RESET idles high and R33 holds BOOT0 low (Table 32, p. 62)", () => {
    const { volts } = onBench({}, () => ({}))
    const idle: Record<string, number> = { IOREF: 3.3, GND: 0, AGND: 0, RESET: 3.3, BOOT0: 0 }
    for (const [pin, name] of listed) if (name in idle) expect.soft(volts(pin), `${name} on ${pin}`).toBeNear(idle[name], 0.07)
    for (const pin of ["CN11-1", "CN11-2", "CN12-1", "CN12-2"]) expect.soft(volts(pin), pin).toBe(0)
  })

  it.each([["JP5 to E5V", { JP5: off }], ["JP6 off", { JP6: off }], ["SB2 open", { SB2: off }]] as const)("%s while the program runs cuts the supply and leaves no warning about VREF+, which is AVDD on this board (Table 32, p. 62)", (_, cut) => {
    const { mcu, set, run } = onBench({ firmware: readFileSync(join(FIRMWARE, "nucleo-l476rg", "blink.elf")) }, () => ({}))
    expect.soft(mcu(), "before").toMatchObject({ powered: true, reference: null })
    set(cut)
    run(200)
    expect.soft(mcu(), "with the supply cut").toMatchObject({ powered: false, reference: null })
    set(Object.fromEntries(Object.keys(cut).map((id) => [id, on])))
    run(200)
    expect.soft(mcu(), "with the supply back").toMatchObject({ powered: true, reference: null })
  })

  it("a jumper from CN7 pin 5 to pin 7 sets BOOT0 high (Table 32 note, p. 62)", () => {
    const { volts } = onBench({}, (c, board) => {
      c.wire(board.pin("CN7-5"), board.pin("CN7-7"))
      return {}
    })
    expect(volts("CN7-7")).toBeNear(3.3, 0.07)
  })

  it("the ST-LINK runs from E5V as well as from the cable, through D3 (schematic sheet 4)", () => {
    const { volts } = onBench({ states: fromOutside }, (c, board) => {
      c.wire(c.supply(-4, 10, 5), board.pin("CN7-6"), [{ y: 15 }])
      return {}
    })
    expect(volts("VCP-RX"), "its TX idles high").toBeNear(3.3, 0.1)
  })

  it("U3 takes 12 V and fails above the 15 V of LD1117 Table 1, alone: the cable still runs the board", () => {
    const vin = (volts: number) => onBench({}, (c, board) => {
      c.wire(c.supply(-4, 10, volts), board.pin("CN6-8"), [{ y: 24 }])
      return {}
    })
    expect.soft(vin(12).failures).toEqual([])
    const over = vin(16)
    expect.soft(over.failures).toHaveLength(1)
    expect.soft(over.volts("CN7-6"), "E5V").toBeNear(0, 0.5)
    expect.soft(over.volts("CN7-5"), "VDD").toBeNear(3.3, 0.07)
  })

  it("an ammeter in place of JP6 reads what the MCU takes and the program runs on (§7.8, p. 24): DS10198 Table 27 (p. 120), 0.55 mA typical at 4 MHz, and LD2's (3.3 V − 2 V) / 510 Ω while it is lit", async () => {
    const { run, wired, amps, volts, lit } = onBench({ states: { JP6: off }, firmware: readFileSync(join(FIRMWARE, "nucleo-l476rg", "blink.elf")), ms: 250 }, (c, board) => {
      const meter = c.part("ammeter", { ref: "PA1", at: [-9, 16], rotation: 270 })
      c.wire(board.pin("CN7-16"), meter.pin("+"), [{ x: -7 }])
      c.wire(meter.pin("-"), board.pin("CN7-5"), [{ y: 15 }])
      return { meter }
    })
    expect.soft(volts("CN7-5"), "VDD through the meter").toBeNear(3.3, 0.07)
    expect.soft(lit("LD2")).toBe(true)
    const withLd2 = amps(wired.meter)
    run(500)
    expect.soft(lit("LD2")).toBe(false)
    const alone = amps(wired.meter)
    expect.soft(alone).toBeNearRel(0.55e-3, 0.2)
    expect.soft(withLd2 - alone).toBeNearRel((3.3 - 2) / 510, 0.15)
  })
})

describe("the buttons and lamps of the Nucleo-L476RG (UM1724 Rev 17 §7.6–7.7, p. 24; MB1136 C-05 sheets 2, 3 and 5)", () => {
  const FULL_BRIGHTNESS_AMPS = 8e-3

  it("B1 pulls PC13 straight to ground; released, PC13 rises through R30, R29 and C15 with (4.7 kΩ + 100 Ω) · 100 nF = 0.48 ms", () => {
    const { volts, set, run } = onBench({}, () => ({}))
    expect.soft(volts("CN7-23"), "released").toBeNear(3.3, 0.07)
    set({ B1: { pressed: true } })
    run(200)
    expect.soft(volts("CN7-23"), "pressed").toBeNear(0, 0.001)
    set({ B1: { pressed: false } })
    run(0.5, 0.1)
    const twoSolverStepsOfRise = 0.04 * 3.3 * Math.exp(-0.5 / 0.48) / 0.48
    expect.soft(volts("CN7-23"), "0.5 ms after the release").toBeNear(3.3 * (1 - (4700 / 4800) * Math.exp(-0.5 / 0.48)), twoSolverStepsOfRise)
    run(5)
    expect.soft(volts("CN7-23"), "released again").toBeNear(3.3, 0.07)
  })

  it("SB17 open takes B1 off PC13 (Table 10, p. 27)", () => {
    const pulledUp = registerScript([everyPortClocked, [register("C", "MODER"), 0], [register("C", "PUPDR"), 4 ** 13]])
    for (const [sb17, want] of [["closed", 0], ["open", 3.3]] as const)
      expect.soft(onBench({ props: { sb17 }, states: { B1: { pressed: true } }, firmware: pulledUp }, () => ({})).volts("CN7-23"), sb17).toBeNear(want, 0.07)
  })

  it("B2 grounds RESET", () => {
    expect(onBench({ states: { RESET: { pressed: true } } }, () => ({})).volts("CN6-3")).toBeNear(0, 0.001)
  })

  it("LD2 lights with PA5 high through 510 Ω and SB21, LD3 from +5V through 1 kΩ", () => {
    const pa5 = (isHigh: boolean, props = {}) => onBench({ props, firmware: outputs((pin) => pin === "PA5" && isHigh, ["PA3"]), ms: SETTLED_MS }, () => ({}))
    const high = pa5(true)
    expect.soft(high.level("LD2")).toBeNearRel((3.3 - 2) / 510 / FULL_BRIGHTNESS_AMPS, 0.15)
    expect.soft(high.level("LD3")).toBeNearRel((5 - 1.85) / 1000 / FULL_BRIGHTNESS_AMPS, 0.15)
    expect.soft(pa5(false).lit("LD2"), "PA5 low").toBe(false)
    const cut = pa5(true, { sb21: "open" })
    expect.soft(cut.lit("LD2"), "SB21 open").toBe(false)
    expect.soft(cut.volts("CN5-6"), "D13 is still PA5").toBeNear(3.3, 0.07)
  })
})

type LabName = "blink" | "button" | "d6" | "analog" | "serial" | "buses"

async function lab(name: LabName) {
  const dir = join(FIRMWARE, "nucleo-l476rg")
  const { doc } = (await readProjectFile(new Blob([new Uint8Array(readFileSync(join(dir, `${name}.emul`)))])))!
  const board = doc.objects.find((object) => object.def === "nucleo-l476rg")!
  expect(board.props?.firmwareData === readFileSync(join(dir, `${name}.elf`)).toString("base64"), "the project carries the checked-in image").toBe(true)
  expect(wiresOverBoards(doc), "its wires keep off the connectors").toEqual([])
  const started = running(doc, board)
  started.run(SETTLED_MS)
  expect(started.mcu()!.halted).toBeFalsy()
  const highFor = (pin: string, isHigh: boolean, limit: number) => {
    let ms = 0
    for (; started.volts(pin) > 1.65 === isHigh && ms < limit; ms++) started.run(1, 1)
    return ms
  }
  return {
    ...started, highFor,
    outsideLed: () => !!started.snapshot().parts[partKey(doc.objects.find((object) => object.props?.ref === "LED1")!.id, "LED")]?.on,
    terminal: () => started.snapshot().terminals[doc.objects.find((object) => object.props?.ref === "TERM1")!.id],
    send: (text: string) => started.loop.sendSerial(doc.objects.find((object) => object.props?.ref === "TERM1")!.id, text),
    turnPot: (pos: number) => {
      const pot = doc.objects.find((object) => object.props?.ref === "RV1")!
      pot.props = { ...pot.props, pos: String(pos) }
      started.loop.setDoc(doc)
      started.run(350)
    },
  }
}

describe("the six Rust labs on the Nucleo-L476RG (stm32l4xx-hal 0.7.1; the figures are those of their sources in firmware/nucleo-l476rg/src/bin)", () => {
  it.each([["blink", "CN5-6", "CN10-11"], ["d6", "CN9-7", "CN10-25"]] as const)("%s holds its pin for 500 ms high and 500 ms low, on both headers", async (name, arduino, morpho) => {
    const b = await lab(name)
    expect.soft(b.mcu()).toMatchObject({ sysclk: 4e6, clock: { source: "MSI" } })
    expect.soft(b.lit("LD2"), "LD2").toBe(name === "blink")
    if (name === "d6") expect.soft(b.outsideLed(), "LED1").toBe(true)
    expect.soft(b.volts(morpho)).toBeNear(b.volts(arduino), 0.01)
    b.highFor(arduino, true, 600)
    expect.soft(b.highFor(arduino, false, 600), "low").toBeNear(500, 2)
    expect.soft(b.highFor(arduino, true, 600), "high").toBeNear(500, 2)
    b.run(SETTLED_MS)
    expect.soft(b.lit("LD2"), "LD2 off").toBe(false)
    if (name === "d6") expect.soft(b.outsideLed(), "LED1 off").toBe(false)
  })

  it("button runs at 80 MHz from HSI16 and the PLL and lights LD2 while B1 is held", { tags: ["slow"] }, async () => {
    const b = await lab("button")
    expect.soft(b.mcu()).toMatchObject({ sysclk: 80e6, clock: { source: "PLL", pllSource: "HSI" } })
    for (const pressed of [false, true, false]) {
      b.set({ B1: { pressed } })
      b.run(SETTLED_MS)
      expect.soft(b.lit("LD2"), `pressed ${pressed}`).toBe(pressed)
    }
  })

  it("analog: ADC1 converts A0 and VREFINT, DAC1 repeats A0 on A2 and TIM2 dims D6", { tags: ["slow"] }, async () => {
    const b = await lab("analog")
    const report = () => /A0=(\d+) {2}VREFINT=(\d+) {2}D6=(\d+)%\r?\n?$/.exec(b.terminal().text.trimEnd())!.slice(1).map(Number)
    const volts = (code: number) => code / 4095 * b.volts("CN5-8")
    const [a0, vrefint, duty] = report()
    expect.soft(b.volts("CN8-1"), "the wiper stands at 0.7 of 3.3 V").toBeNear(2.31, 0.03)
    expect.soft(volts(a0), "ADC code").toBeNear(b.volts("CN8-1"), 0.01)
    expect.soft(volts(vrefint), "DS10198 Table 26 (p. 117): 1.182 to 1.232 V").toBeNear(1.207, 0.025)
    expect.soft(duty).toBe(Math.floor(a0 * 100 / 4095))
    expect.soft(b.volts("CN8-3"), "A2 follows A0").toBeNear(b.volts("CN8-1"), 0.01)
    expect.soft(b.outsideLed()).toBe(true)
    b.turnPot(1)
    expect.soft(report()).toMatchObject({ 0: 0, 2: 0 })
    expect.soft(b.volts("CN8-3"), "DS10198 Rev 11 Table 82: the buffered output is specified from 0.2 V").toBeNear(0.2, 0.005)
    b.turnPot(0)
    expect.soft(b.volts("CN8-3"), "and up to VREF+ − 0.2 V").toBeNear(b.volts("CN5-8") - 0.2, 0.005)
    b.turnPot(1)
    expect.soft(b.outsideLed()).toBe(false)
    expect.soft(b.terminal().framingErrors).toBe(0)
  })

  it("serial echoes in upper case past the end of its 64-byte circular DMA buffer", async () => {
    const b = await lab("serial")
    expect.soft(b.terminal().text).toContain("USART2 ready")
    const message = "rust on the nucleo-64. ".repeat(4)
    b.send(message)
    b.run(150)
    expect.soft(b.terminal().text).toContain(message.toUpperCase())
    expect.soft(b.terminal().framingErrors).toBe(0)
  })

  it("buses writes and reads the 24C02 over I2C1 and passes the byte from D11 to D12 over SPI1", async () => {
    expect((await lab("buses")).terminal().text).toContain("I2C1 read A5. SPI1 received A5.")
  })

  it("blink stops in reset and without the cable, and starts again after each", async () => {
    const b = await lab("blink")
    const stops: [States, States][] = [[{ RESET: { pressed: true } }, { RESET: { pressed: false } }], [{ USB: off }, { USB: on }]]
    for (const [stop, start] of stops) {
      b.set(stop)
      b.run(SETTLED_MS)
      expect.soft(b.lit("LD2"), JSON.stringify(stop)).toBe(false)
      b.set(start)
      b.run(SETTLED_MS)
      expect.soft(b.lit("LD2"), JSON.stringify(start)).toBe(true)
    }
  })
})

describe("STM32L476RG register map", () => {
  it("keeps SRAM2 separate and has no F4 GPIO alias", () => {
    const m = new Stm32(STM32L476RG)
    expect(m.bus.memoryAt(0x20017fff)?.kind).toBe("ram")
    expect(m.bus.memoryAt(0x20018000)).toBeFalsy()
    expect(m.bus.memoryAt(0x10007fff)?.kind).toBe("ram")
    expect(m.bus.read(0x1fff75e0, 2)).toBe(1024)
    expect(m.bus.peripherals.find((p) => p.base === 0x40020000)?.name).toBe("DMA1")
  })

  it("uses MSI ranges and the L4 bus prescalers, and cannot switch to an absent HSE", () => {
    const m = new Stm32(STM32L476RG)
    m.rcc.hse = null
    m.bus.write32(0x40021000, 0x99 | (1 << 16)) // MSI range 9, MSIRGSEL, MSION, HSEON
    m.bus.write32(0x40021008, (5 << 11) | (4 << 8) | (8 << 4) | 2)
    expect(m.clocks).toMatchObject({ source: "MSI", sysclk: 24e6, hclk: 12e6, pclk1: 6e6, pclk2: 3e6 })
    expect(m.bus.read32(0x40021000) & (1 << 17)).toBe(0)
    expect(m.bus.read32(0x40021008) & 12).toBe(0)
  })

  it("routes a falling edge on PC13 through SYSCFG to EXTI13", () => {
    const m = new Stm32(STM32L476RG)
    m.bus.write32(0x4002104c, 4)
    m.bus.write32(0x48000800, ~(3 << 26))
    m.bus.write32(0x40021060, 1)
    m.bus.write32(0x40010014, 2 << 4)
    m.bus.write32(0x40010400, 1 << 13)
    m.bus.write32(0x4001040c, 1 << 13)
    m.gpio[2].setInput(13, true)
    expect(m.bus.read32(0x40010414)).toBe(0)
    m.gpio[2].setInput(13, false)
    expect(m.bus.read32(0x40010414)).toBe(1 << 13)
    m.bus.write32(0x40010414, 1 << 13)
    expect(m.bus.read32(0x40010414)).toBe(0)
  })

  it("gates GPIO writes and resets the analog modes via AHB2", () => {
    const m = new Stm32(STM32L476RG)
    const write = (a: number, v: number) => m.bus.write(a, v, 4)
    const pa = 0x48000000
    write(pa, 0)
    write(0x4002104c, 1)
    expect(m.bus.read(pa, 4)).toBe(0xabffffff)
    write(pa, 1 << 10)
    write(pa + 0x18, 1 << 5)
    expect(m.gpio[0].driveOf(5)).toBe("high")
    write(pa + 0x28, 1 << 5)
    expect(m.gpio[0].driveOf(5)).toBe("low")
    write(0x4002102c, 1)
    write(pa, 0)
    write(0x4002102c, 0)
    expect(m.gpio[0].driveOf(5)).toBeNull()
    expect(m.gpio[0].mode(5)).toBe(3)
  })
})
