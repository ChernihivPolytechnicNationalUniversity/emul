import { describe, expect, it } from "vitest"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { builder } from "@/schematic/builder"
import { nucleoF429zi } from "@/schematic/components/nucleo-f429zi"
import { GRID } from "@/schematic/grid"
import { getDef } from "@/schematic/registry"
import { partKey, pinKey, type PartState } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { coreOn } from "../lib/core-on"
import { EYE_SETTLED } from "../lib/eye"
import { registerScript } from "../lib/register-script"
import { started } from "../lib/run-bench"
import { grounded } from "../lib/supply-bench"

const headerPin = (mcu: string) => nucleoF429zi.pins.find((pin) => pin.mcu === mcu)!.id

function bench(states: Record<string, PartState> = {}, drivenHigh?: string) {
  const { place, wire, doc } = builder(GRID)
  const board = place("nucleo-f429zi", 0, 0)
  grounded({ place, wire }, board)
  const parts = Object.fromEntries(Object.entries(states).map(([id, state]) => [partKey(board.id, id), state]))
  if (drivenHigh) {
    const level = place("logic-state", 100, 0)
    wire(level, "OUT", board, drivenHigh)
    parts[partKey(level.id, "S")] = { on: true }
  }
  const loop = new SimLoop()
  const failures: string[] = []
  loop.onFailure = (failure) => failures.push(failure.damage.reason)
  loop.setDoc(doc)
  loop.setParts(parts)
  loop.setRunning(true)
  for (let clock = 0; clock <= EYE_SETTLED * 1000; clock += 30) loop.advance(clock)
  const snap = loop.snapshot()!
  expect(failures).toEqual([])
  return { volts: (pin: string) => snap.pinVoltage[pinKey(board.id, pin)], lit: (led: string) => !!snap.parts[partKey(board.id, led)]?.on }
}

const V5 = "CN8-9"
const V3V3 = "CN8-7"
const AVDD = "CN10-1"
const AREF = "CN7-6"
const off = { on: false }
const closed = { on: true }

describe("nucleo-f446re headers", () => {
  it("routes the shield pins, isolates PH0 and exposes C26 on CN10-18 (UM1724 pp. 24–25, 48–49, 59, MB1136 C-04 pp. 3, 5, DS10693 pp. 50, 58–60, 76–80, RM0390 pp. 95–96)", () => {
    const { doc, place } = builder(GRID)
    const board = place("nucleo-f446re", 0, 0)
    const pins = getDef(board.def)!.pins
    const contact = (id: string) => pins.find(pin => pin.id === id)
    for (const [id, mcu, fn] of [
      ["CN5-2", "PC7", "TIM8_CH2"], ["CN5-3", "PB6", "TIM4_CH1 or GPIO CS"], ["CN5-4", "PA7", "TIM14_CH1 or SPI1_MOSI"],
      ["CN8-1", "PA0", "ADC123_IN0"], ["CN8-2", "PA1", "ADC123_IN1"], ["CN8-3", "PA4", "ADC12_IN4"],
      ["CN8-4", "PB0", "ADC12_IN8"], ["CN8-5", "PC1", "ADC123_IN11"], ["CN8-6", "PC0", "ADC123_IN10"],
    ]) expect.soft(contact(id), id).toMatchObject({ mcu, fn })
    expect.soft(contact("CN7-29"), "SB55 open").toMatchObject({ label: "PH0", kind: "nc", mcu: undefined })
    expect.soft(contact("CN10-18"), "U5 pin 30").toMatchObject({ label: "NC", kind: "power", fn: "VCAP_1", mcu: undefined })
    const jp6 = partKey(board.id, "JP6")
    doc.parts[jp6] = off
    const { loop, run } = started(doc)
    const vcap = pinKey(board.id, "CN10-18")
    expect.soft(run(0.001).pinVoltage[vcap], "JP6 open").toBeNear(0, 0.001)
    loop.setParts({ ...doc.parts, [jp6]: closed })
    expect.soft(run(20e-6).pinVoltage[vcap], "160 mA into 4.7 µF").toBeNearRel(0.16 * 20e-6 / 4.7e-6, 0.05)
    expect.soft(run(0.001).pinVoltage[vcap], "scale 3 with PLL off").toBeNear(1.14, 0.001)
    loop.dispose()
  })
})

describe("the Nucleo-144's 0 Ω links and solder bridges (MB1137 sheets 1, 2, 5 and 6)", () => {
  it("every one on the board is a switch with a label that says what it joins", () => {
    const links = boardLayoutOf(nucleoF429zi)!.parts.filter((part) => part.kind === "ZeroOhmLink" || part.kind === "SolderBridge")
    expect(links.map(({ ref }) => ref).sort()).toEqual(["SB10", "SB11", "SB12", "SB14", "SB15", "SB2", "SB3", "SB5", "SB6"])
    for (const { bind } of links) expect.soft(nucleoF429zi.parts.find((part) => part.id === bind), bind).toMatchObject({ type: "switch", label: expect.stringMatching(/↔/) })
  })

  it("the seven that lead to nothing simulated are marked Soon and cannot be pressed", () => {
    const soon = boardLayoutOf(nucleoF429zi)!.soon.map(({ ref }) => ref)
    for (const id of ["SB4", "SB7", "SB8", "SB9", "SB13", "SB16", "SB17"]) {
      expect.soft(soon, id).toContain(id)
      expect.soft(nucleoF429zi.parts.some((part) => part.id === id), id).toBe(false)
    }
  })

  it("SB11 joins PA1 to D72 only while it is closed", () => {
    expect(nucleoF429zi.model).toContainEqual({ kind: "SW", a: "$PA1", b: "CN9-13", part: "SB11", closed: "on" })
  })

  it("SB3 off cuts the 3.3 V regulator from the rail and leaves 5 V up", () => {
    const { volts } = bench({ SB3: off })
    expect.soft(volts(V5)).toBeNear(5, 0.05)
    expect.soft(volts(V3V3)).toBeNear(0, 0.05)
    expect.soft(bench().volts(V3V3), "as shipped").toBeNear(3.3, 0.03)
  })

  it("SB12 feeds AREF and SB156 feeds VBAT from VDD (UM1974 pp. 23, 30, 32, MB1137 p. 2, RM0410 pp. 466, 469, RM0090 pp. 416, 418)", () => {
    const shipped = bench()
    for (const pin of [AVDD, AREF]) expect.soft(shipped.volts(pin), pin).toBeNear(3.3, 0.03)
    const cut = bench({ SB12: off })
    expect.soft(cut.volts(V3V3)).toBeNear(3.3, 0.03)
    for (const pin of [AVDD, AREF]) expect.soft(cut.volts(pin), pin).toBeLessThan(3)

    const adc1 = 0x40012000
    const vbat = registerScript([
      [0x40023844, 1 << 8],
      [adc1 + 0x304, 1 << 22],
      [adc1 + 0x0c, 7 << 24],
      [adc1 + 0x34, 18],
      [adc1 + 0x08, 1],
    ])
    for (const id of ["nucleo-f429zi", "nucleo-f767zi"]) {
      const { doc, place, wire } = builder(GRID)
      const board = place(id, 0, 0, { firmware: "vbat.elf", firmwareData: vbat.toString("base64") })
      doc.parts[partKey(board.id, "USB")] = off
      doc.parts[partKey(board.id, "SB3")] = off
      wire(place("supply", -15, 5, { voltage: "3 V" }), "V", board, V3V3)
      grounded({ place, wire }, board)
      const { loop, run } = started(doc)
      const { bus } = coreOn(loop, board.id)
      run(0.001)
      bus.write32(adc1 + 0x08, (1 << 30) | 1)
      run(0.001)
      expect.soft(bus.read32(adc1 + 0x4c), `${id} VBAT/4 at 3 V`).toBeNear(1024, 2)
      loop.dispose()
    }
  })

  it("SB2 off darkens LD8 with the OTG cable in", () => {
    expect.soft(bench({ CN13: closed }).lit("LD8"), "as shipped").toBe(true)
    expect.soft(bench({ CN13: closed, SB2: off }).lit("LD8")).toBe(false)
  })

  it.each([["SB10", "PF10", "PD13"], ["SB14", "PF5", "PD12"], ["SB15", "PF3", "PD11"]])("%s closed joins %s and %s, which ship apart", (id, a, b) => {
    const driven = headerPin(a), other = headerPin(b)
    expect.soft(bench({}, driven).volts(other), "as shipped").toBeNear(0, 0.1)
    expect.soft(bench({ [id]: closed }, driven).volts(other), "bridged").toBeNear(3.3, 0.05)
  })
})
