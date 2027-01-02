/**
 * Clock sources on the field: the lab 1 stand boots on its 8 MHz crystal (HSE ready 2 ms
 * after the firmware switches it on), stops in Error_Handler when the crystal is taken away,
 * and runs with a warning when an oscillator module replaces it without HSEBYP; a bare
 * F429 runs the Nucleo blink firmware (HSE bypass) from an oscillator module, but only while
 * the module has VCC; the Nucleo's own 32.768 kHz crystal takes 2 s to start.
 */
import { describe, expect, it } from "vitest"
import { GRID } from "@/schematic/geometry"
import { builder, connect, connections, rewire } from "@/schematic/builder"
import { lab1Stand } from "@/schematic/examples"
import { partKey, type Schematic } from "@/schematic/types"
import { SimLoop, type McuStatus } from "@/sim/loop"
import { coreOn } from "../lib/core-on"
import { exampleBase64 } from "../lib/firmware"
import { registerScript } from "../lib/register-script"
import { grounded } from "../lib/supply-bench"

/** A loop over a document, with the core of the one MCU on it and a tick-by-tick runner. */
function start(doc: Schematic, mcuId: string) {
  const loop = new SimLoop()
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  let clock = 0
  loop.advance(clock)
  const core = coreOn(loop, mcuId)
  /** Advance by `seconds` in `tick`-second steps, sampling the status after each. */
  const run = (seconds: number, tick = 0.03, sample?: (st: McuStatus, t: number) => void) => {
    const end = clock + seconds * 1000
    while (clock < end) {
      clock = Math.min(end, clock + tick * 1000)
      loop.advance(clock)
      if (sample) sample(loop.snapshot()!.mcus[mcuId], clock / 1000)
    }
  }
  const status = () => loop.snapshot()!.mcus[mcuId]
  const inFunction = (name: string) => {
    const sym = core.firmware?.symbols.find((s) => s.name === name)
    const pc = core.cpu.pc
    return sym ? pc >= sym.value && pc < sym.value + Math.max(sym.size, 16) : false
  }
  return { loop, core, run, status, inFunction }
}
const label = (st: McuStatus) => `${st.clock.source}${st.clock.source === "PLL" ? `←${st.clock.pllSource}` : ""} ${(st.sysclk / 1e6).toFixed(0)} MHz, HSE ${st.clock.hse ? `${st.clock.hse.hz / 1e6} MHz ${st.clock.hse.kind}` : "none"}`
const problems = (st: McuStatus) => st.clock.problems.join("; ")
const UNGUARANTEED_HSE = "OSC_IN carries an external clock, but HSEBYP is not set: ST does not guarantee the HSE in this mode"

function lab1WithoutCrystal() {
  const doc = lab1Stand.build(GRID)
  const dd = doc.objects.find((o) => o.def === "stm32f746ig")!
  dd.props = { ...dd.props, firmware: "lab1-f746.elf", firmwareData: exampleBase64("lab1-f746.elf") }
  const zq = doc.objects.find((o) => o.def === "crystal")!
  doc.objects = doc.objects.filter((o) => o !== zq)
  rewire(doc, (w) => (w.from.object !== zq.id && w.to.object !== zq.id ? w : null))
  return { doc, dd }
}

describe("clock sources", () => {
  it("lab 1 stand starts its 8 MHz crystal on PH0/PH1", () => {
    const doc = lab1Stand.build(GRID)
    const dd = doc.objects.find((o) => o.def === "stm32f746ig")!
    dd.props = { ...dd.props, firmware: "lab1-f746.elf", firmwareData: exampleBase64("lab1-f746.elf") }
    const { core, run, status } = start(doc, dd.id)
    // HSEON and HSERDY as the firmware sees them, sampled every 100 µs of the loop.
    let onAt = -1
    let readyAt = -1
    run(0.02, 1e-4, (_, t) => {
      const cr = core.rcc.get("CR")
      if (onAt < 0 && cr & (1 << 16)) onAt = t
      if (readyAt < 0 && cr & (1 << 17)) readyAt = t
    })
    expect.soft(onAt * 1e3, "firmware switched HSE on (ms)").toBeNear(0.4, 0.5)
    expect.soft((readyAt - onAt) * 1e3, "crystal start-up: HSERDY 2 ms later (ms)").toBeNear(2, 0.15)
    expect.soft(label(status()), "clock tree").toBe("PLL←HSE 50 MHz, HSE 8 MHz crystal")
    expect.soft(problems(status()), "no clock problem").toBe("")
    expect.soft(status().running, "running").toBe(true)
  })

  it("lab 1 stand without the crystal ends in Error_Handler", () => {
    const { doc, dd } = lab1WithoutCrystal()
    const { loop, run, status, inFunction } = start(doc, dd.id)
    run(0.05)
    expect.soft(problems(status()), "the inspector says why").toBe("HSE on: no crystal on OSC_IN/OSC_OUT")
    expect.soft(status().clock.waiting, "the program waits for a clock").toBe(true)
    expect.soft(label(status()), "still on HSI").toBe("HSI 16 MHz, HSE none")
    run(0.2)
    expect.soft(inFunction("Error_Handler"), `HAL timed out into Error_Handler, pc 0x${status().pc.toString(16)}`).toBe(true)
    const vd1 = doc.objects.find((o) => o.props?.ref === "VD1")!
    expect.soft(loop.snapshot()!.parts[partKey(vd1.id, "LED")]?.on ?? false, "L1 never lit").toBeFalsy()
  })

  it("lab 1 stand with an oscillator module instead (firmware wants a crystal)", () => {
    const { doc, dd } = lab1WithoutCrystal()
    const extra = builder(GRID)
    const g = extra.place("oscillator", 40, 40, { value: "8 MHz" })
    const v = extra.place("supply", 40, 36, { value: "+3V3", voltage: "3.3 V" })
    const gnd = extra.place("ground", 40, 44)
    extra.wire(g, "OUT", dd, "PH0")
    extra.wire(v, "V", g, "VCC")
    extra.wire(g, "GND", gnd, "GND")
    doc.objects.push(...extra.doc.objects)
    connect(doc, ...connections(extra.doc))
    const { run, status } = start(doc, dd.id)
    run(0.05)
    expect.soft(problems(status()), "the inspector warns").toBe(UNGUARANTEED_HSE)
    expect.soft(status().clock.waiting, "nothing waits for a clock").toBe(false)
    expect.soft(label(status()), "the module clocks the PLL").toBe("PLL←HSE 50 MHz, HSE 8 MHz clock")
  })

  describe("bare STM32F429 on an oscillator module, Nucleo blink firmware (HSE bypass)", () => {
    const build = (vccWired: boolean, gndWired = true) => {
      const { doc, place, wire } = builder(GRID)
      const dd = place("stm32f429zi", 0, 0, { firmware: "nucleo-blink.elf", firmwareData: exampleBase64("nucleo-blink.elf") })
      const v33 = place("supply", -6, 0, { value: "+3V3", voltage: "3.3 V" })
      const gnd = place("ground", -6, 10)
      wire(v33, "V", dd, "VDD")
      wire(v33, "V", dd, "VDDA")
      wire(dd, "VSS", gnd, "GND")
      const g = place("oscillator", 20, 0, { value: "8 MHz" })
      wire(g, "OUT", dd, "PH0")
      if (gndWired) wire(g, "GND", gnd, "GND")
      if (vccWired) wire(v33, "V", g, "VCC")
      const r = place("resistor", 20, 20, { value: "510 Ω" })
      const led = place("led", 26, 20, { value: "green" })
      wire(dd, "PB0", r, "1")
      wire(r, "2", led, "1")
      wire(led, "2", gnd, "GND")
      return { doc, dd, led }
    }

    it("runs from the powered module", () => {
      const powered = build(true)
      const a = start(powered.doc, powered.dd.id)
      a.run(0.05)
      expect.soft(label(a.status()), "clock tree").toBe("PLL←HSE 180 MHz, HSE 8 MHz clock")
      expect.soft(problems(a.status()), "no clock problem").toBe("")
      let lit = false
      a.run(0.6, 0.03, () => {
        lit ||= a.loop.snapshot()!.parts[partKey(powered.led.id, "LED")]?.on ?? false
      })
      expect.soft(lit, "LD1 blinks").toBe(true)
    })

    it("has no clock from the module without its ground", () => {
      const floating = build(true, false)
      const b = start(floating.doc, floating.dd.id)
      b.run(0.05)
      expect(problems(b.status())).toBe("HSE bypass on: no external clock on OSC_IN")
    })

    it("has no clock from the module without VCC", () => {
      const dead = build(false)
      const b = start(dead.doc, dead.dd.id)
      b.run(0.05)
      expect.soft(problems(b.status()), "module without VCC: no clock").toBe("HSE bypass on: no external clock on OSC_IN")
      expect.soft(label(b.status()), "core stays on HSI").toBe("HSI 16 MHz, HSE none")
      b.run(0.2)
      expect.soft(b.status().halted?.replace(/at 0x[0-9a-f]+/, "") ?? "running", "blink's Error_Handler (bkpt 0xEE)").toBe("bkpt : bkpt #238")
    })
  })

  const mb1137 = { link: "SB3", vdd: "CN8-7", vin: "CN8-15", source: "UM1974 pp. 23–24, 26–27, MB1137 pp. 1–3, 6, DS11532 pp. 137–138, RM0410 pp. 164–165" }
  it.each([
    { id: "nucleo-f429zi", ...mb1137 },
    { id: "nucleo-f767zi", ...mb1137 },
    { id: "nucleo-f446re", link: "SB2", vdd: "CN6-4", vin: "CN6-8", source: "UM1724 pp. 22–26, 48, MB1136 C-04 pp. 2–5, DS10693 p. 105, RM0390 pp. 127–128, 158–159" },
  ])("$id takes 8 MHz from powered ST-LINK and starts X2 in 2 s ($source)", ({ id, link, vdd, vin }) => {
    const { doc, place, wire } = builder(GRID)
    const hseBypass = registerScript([[0x40023800, (1 << 18) | (1 << 16) | 1]])
    const u = place(id, 0, 0, { firmware: "bypass.elf", firmwareData: hseBypass.toString("base64") })
    const { core, run, loop } = start(doc, u.id)
    run(0.02)
    expect.soft(core.clockStatus().hse, "ST-LINK MCO on PH0").toMatchObject({ hz: 8e6, kind: "clock" })
    expect.soft(core.rcc.hseHz(), "HSE ready in bypass mode").toBe(8e6)
    const set = (address: number, bits: number) => core.bus.write32(address, core.bus.read32(address) | bits)
    set(0x40023840, 1 << 28)
    set(0x40007000, 1 << 8)
    set(0x40023870, (1 << 15) | (1 << 8) | 1)
    // The board has told the core about its crystal: the core goes on alone, without the solver.
    const onAt = core.time
    for (let t = 0; t < 2.1 && !(core.bus.read32(0x40023870) & 2); t += 0.005) core.runUntil(core.time + 0.005)
    expect.soft(core.time - onAt, "LSERDY 2 s after LSEON (s)").toBeNear(2, 0.02)
    const clock = core.clockStatus()
    expect.soft(clock.lse, "LSE source").toMatchObject({ hz: 32768, kind: "crystal" })
    expect.soft(clock.problems, "no clock problem once it runs").toEqual([])
    expect.soft(core.rcc.rtcHz(), "RTC clocked from LSE").toBe(32768)
    const cr = (value: number) => core.bus.write32(0x40023800, value)
    cr(1)
    core.runUntil(core.time + 0.001)
    cr((1 << 16) | 1)
    core.runUntil(core.time + 0.005)
    expect.soft(core.rcc.hseHz(), "HSEON without HSEBYP runs on the ST-LINK clock").toBe(8e6)
    expect.soft(core.clockStatus().problems, "and is reported").toEqual([UNGUARANTEED_HSE])
    loop.dispose()

    doc.parts[partKey(u.id, "USB")] = { on: false }
    doc.parts[partKey(u.id, link)] = { on: false }
    wire(place("supply", -15, 5, { voltage: "3.3 V" }), "V", u, vdd)
    grounded({ place, wire }, u)
    const external = start(doc, u.id)
    external.run(0.02)
    expect.soft(external.status().powered, "external 3.3 V powers the target").toBe(true)
    expect.soft(external.core.rcc.hseHz(), "U2 has no supply").toBe(0)
    wire(place("supply", -15, 15, { voltage: "10 V" }), "V", u, vin)
    external.loop.setDoc(doc)
    external.run(0.02)
    expect.soft(external.core.rcc.hseHz(), "VIN powers U2 through D4").toBe(8e6)
    external.loop.dispose()
  })
})
