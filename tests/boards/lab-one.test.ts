/**
 * Lab 1. Its firmware (an STM32CubeIDE project for the STM32F746IGT6 teaching stand) lights L1..L4
 * (PB6, PB7, PH4, PI8) in the 1/2/3/4-second staircase main.c describes, at 50 MHz from the 8 MHz
 * crystal: on the bare chip to the tick, then on the "STM32F746 stand" schematic through the real
 * resistors and diodes. Then the lab completed for variant 1 on the Open746I-C, a running light stepped
 * by the joystick: C runs it LED1→LED4, B the other way, A and D lengthen and shorten the dwell between
 * 1 and 5 s, the centre stops it. Every joystick edge restarts TIM7 through EXTI and the lines are read
 * once they have held still for 20 ms.
 */
import { beforeAll, describe, expect, it } from "vitest"
import { LogicStore } from "@/components/logic/logic-store"
import { STM32F746IG } from "@/mcu/chip"
import { Stm32, parsePad } from "@/mcu/stm32f429"
import { lab1RunningLight, lab1Stand } from "@/schematic/examples"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey } from "@/schematic/types"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { buffer, example, exampleBase64 } from "../lib/firmware"

describe("lab-one on the bare F746", () => {
  const LEDS = { L1: parsePad("PB6")!, L2: parsePad("PB7")!, L3: parsePad("PH4")!, L4: parsePad("PI8")! }
  function bare() {
    const mcu = new Stm32(STM32F746IG)
    mcu.load(buffer(example("lab1-f746.elf")), "lab1-f746.elf")
    return mcu
  }

  describe("at the first HAL_Delay", () => {
    const mcu = bare()
    beforeAll(() => {
      const halDelay = mcu.firmware!.symbols.find((s) => s.name === "HAL_Delay")!.value & ~1
      mcu.cpu.breakpoints.add(halDelay)
      mcu.run(0.01)
    })

    it("stops at the breakpoint about 0.6 ms after reset", () => {
      expect(mcu.cpu.halted?.reason ?? "running").toBe("bkpt")
      // The coarse 20k-cycle time slices around the HSI→PLL switch blur it by up to a slice.
      expect(mcu.time * 1e3).toBeNear(0.6, 1)
    })

    it("runs from the PLL at 50 MHz", () => {
      expect(mcu.clocks.sysclk, "SYSCLK = 8 MHz / 4 × 50 / 2").toBe(50e6)
      expect(mcu.flash.get("ACR") & 0xf, "flash latency").toBe(1)
      expect((mcu.pwr.get("CR1") >>> 14) & 3, "regulator scale 3").toBe(1)
      expect((mcu.pwr.get("CR1") >>> 16) & 3, "over-drive switched").toBe(3)
      expect(mcu.cpu.scs.systRvr + 1, "SysTick 1 kHz").toBe(50000)
    })

    it("has the MPU background region CubeMX generates", () => {
      expect(mcu.cpu.scs.mpuCtrl & 1).toBe(1)
      // XN, no access, shareable, SRD 0x87, 4 GB, enabled.
      expect(mcu.cpu.scs.mpuRasr[0] >>> 0).toBe(0x1004873f)
      expect(mcu.cpu.scs.mpuRbar[0] >>> 0).toBe(0)
    })

    it("has only L1 on after MX_GPIO_Init and the first write", () => {
      const drives = Object.fromEntries(Object.entries(LEDS).map(([n, pad]) => [n, mcu.padDrive(pad) ?? "float"]))
      expect(drives).toEqual({ L1: "high", L2: "low", L3: "low", L4: "low" })
    })

    it("pulls the joystick up", () => {
      for (const p of ["PG2", "PG3", "PD4", "PD5", "PI11"]) expect(mcu.padDrive(parsePad(p)!) ?? "float", p).toBe("pullup")
    })
  })

  describe("over 22 s from reset", () => {
    const mcu = bare()
    const edges: Record<string, { t: number; level: unknown }[]> = {}

    beforeAll(() => {
      const last: Record<string, unknown> = {}
      for (const [n, pad] of Object.entries(LEDS)) {
        edges[n] = []
        last[n] = mcu.padDrive(pad) ?? "float"
      }
      while (mcu.time < 22 && mcu.running) {
        if (!mcu.run(1e-4)) break
        for (const [name, pad] of Object.entries(LEDS)) {
          const d = mcu.padDrive(pad) ?? "float"
          if (d !== last[name]) edges[name].push({ t: mcu.time, level: d })
          last[name] = d
        }
      }
    })

    it("keeps the core running", () => {
      expect(mcu.cpu.halted?.message).toBeUndefined()
      expect(mcu.running).toBe(true)
    })

    // L1 on, +1 s L2 on, +2 s L3 on, +3 s L4 on, +4 s L1 off, +1 s L2 off, +2 s L3 off, +3 s L4 off,
    // +4 s and around again. HAL_Delay(n) waits n+1 SysTick ticks, so every step runs 1 ms long and
    // the cycle is 20.008 s; the main loop starts ~0.6 ms after reset.
    const onAt = { L1: 0, L2: 1.001, L3: 3.002, L4: 6.003 }
    const offAt = { L1: 10.004, L2: 11.005, L3: 13.006, L4: 16.007 }
    const CYCLE = 20.008
    const T_MAIN = 0.0006
    const TOL = 0.0005

    it("steps every LED through the staircase and around again", () => {
      for (const n of Object.keys(LEDS) as (keyof typeof onAt)[]) {
        const highs = edges[n].filter((x) => x.level === "high").map((x) => x.t)
        const lows = edges[n].filter((x) => x.level === "low").map((x) => x.t)
        const rises = [onAt[n], onAt[n] + CYCLE].filter((t) => t < 22)
        expect.soft(highs, `${n} turns on`).toHaveLength(rises.length)
        rises.forEach((t, i) => expect.soft(highs[i], `${n} on, turn ${i + 1}`).toBeNear(T_MAIN + t, TOL))
        expect.soft(lows.find((t) => t > highs[0]), `${n} off`).toBeNear(T_MAIN + offAt[n], TOL)
      }
    })
  })
})

describe("lab-one on its stand, through the circuit", () => {
  const LEDS = ["VD1", "VD2", "VD3", "VD4"]
  const doc = lab1Stand.build(GRID)
  const dd = doc.objects.find((o) => o.def === "stm32f746ig")!
  const byRef = (ref: string) => doc.objects.find((o) => o.props?.ref === ref)!
  dd.props = { ...dd.props, firmware: "lab1-f746.elf", firmwareData: exampleBase64("lab1-f746.elf") }

  /** The stand just switched on. */
  function stand() {
    const loop = new SimLoop()
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    loop.advance(0)
    let clock = 0
    const run = (seconds: number, sample?: (snap: Snapshot) => void) => {
      const end = clock + seconds * 1000
      while (clock < end) {
        clock = Math.min(end, clock + 30)
        loop.advance(clock)
        sample?.(loop.snapshot()!)
      }
      return loop.snapshot()!
    }
    const press = (ref: string, pressed: boolean) => loop.setParts({ [partKey(byRef(ref).id, "SW")]: { pressed } })
    return { run, press }
  }
  const ledOn = (s: Snapshot, ref: string) => s.parts[partKey(byRef(ref).id, "LED")]?.on ?? false
  const ledStr = (s: Snapshot) => LEDS.map((l) => (ledOn(s, l) ? "●" : "○")).join("")
  const volts = (s: Snapshot, pin: string) => s.pinVoltage[pinKey(dd.id, pin)]

  describe("boot", () => {
    let snap: Snapshot
    beforeAll(() => {
      snap = stand().run(0.05)
    })

    it("loads and runs the firmware at 50 MHz", () => {
      const st = snap.mcus[dd.id]
      expect(st?.firmware ?? "none", "MCU loaded").toBe("lab1-f746.elf")
      expect(st?.halted, "halted").toBeFalsy()
      expect(st?.running, "core running").toBe(true)
      expect(st?.sysclk ?? 0, "SYSCLK").toBe(50e6)
    })

    it("powers VDD and idles NRST high on the pull-up", () => {
      expect.soft(volts(snap, "VDD"), "VDD").toBeNear(3.3, 0.01)
      expect.soft(volts(snap, "NRST"), "NRST").toBeNear(3.3, 0.01)
    })

    it("pulls the joystick up", () => {
      for (const p of ["PG2", "PG3", "PD4", "PD5", "PI11"]) expect.soft(volts(snap, p), p).toBeNear(3.3, 0.05)
    })

    it("lights L1 through its 1 kΩ", () => {
      expect(ledStr(snap)).toBe("●○○○")
      expect(Math.abs(snap.pinCurrent[pinKey(byRef("R2").id, "1")]) * 1e3, "mA").toBeNear(((3.3 - 1.9) / 1e3) * 1e3, 0.3)
    })
  })

  describe("staircase: L2 at 1 s, L3 at 3 s, L4 at 6 s, then off from 10 s", () => {
    const onAt: Record<string, number> = {}
    let snap: Snapshot
    beforeAll(() => {
      const { run } = stand()
      run(0.05)
      snap = run(11.5, (s) => {
        for (const l of LEDS) if (onAt[l] === undefined && ledOn(s, l)) onAt[l] = s.time
      })
    })

    it("lights each LED in its turn and has L1 and L2 off again at 11.5 s", () => {
      for (const [led, t] of [["VD1", 0.03], ["VD2", 1], ["VD3", 3], ["VD4", 6]] as const) expect.soft(onAt[led], led).toBeNear(t, 0.05)
      expect(ledStr(snap)).toBe("○○●●")
    })
  })

  it("pulls PD4 to ground while SA4 is pressed", () => {
    const { run, press } = stand()
    run(0.05)
    press("SA4", true)
    let snap = run(0.05)
    expect.soft(volts(snap, "PD4"), "PD4 while pressed").toBeNear(0, 0.05)
    expect.soft(volts(snap, "PD5"), "PD5 untouched").toBeNear(3.3, 0.05)
    press("SA4", false)
    snap = run(0.05)
    expect.soft(volts(snap, "PD4"), "PD4 released").toBeNear(3.3, 0.05)
  })

  it("SA1 holds the core in reset, and the staircase starts from the top once it is let go", () => {
    const { run, press } = stand()
    run(1.5)
    press("SA1", true)
    const held = run(0.1)
    expect.soft(volts(held, "NRST"), "held: NRST").toBeNear(0, 0.05)
    expect.soft(held.mcus[dd.id].powered, "held: core powered").toBe(false)
    expect.soft(ledStr(held), "held: LEDs").toBe("○○○○")
    press("SA1", false)
    const back = run(0.1)
    expect.soft(back.mcus[dd.id].powered && back.mcus[dd.id].running, "let go: core restarted").toBe(true)
    expect.soft(back.mcus[dd.id].time, "let go: core time").toBeLessThan(0.15)
    expect.soft(ledStr(back), "let go: LEDs").toBe("●○○○")
  })

  describe("100 V on the +3V3 rail", () => {
    const doc2 = lab1Stand.build(GRID)
    const dd2 = doc2.objects.find((o) => o.def === "stm32f746ig")!
    dd2.props = { ...dd2.props, firmware: "lab1-f746.elf", firmwareData: exampleBase64("lab1-f746.elf") }
    const rail = doc2.objects.find((o) => o.def === "supply")!
    rail.props = { ...rail.props, value: "+100V", voltage: "100 V" }
    let s2: Snapshot
    beforeAll(() => {
      const loop2 = new SimLoop()
      loop2.setDoc(doc2)
      loop2.setParts(doc2.parts)
      loop2.setRunning(true)
      let t = 0
      loop2.advance(t)
      for (let i = 0; i < 10; i++) loop2.advance((t += 30))
      s2 = loop2.snapshot()!
    })

    it("burns out DD1 and halts the core", () => {
      const dmg = s2.damage[dd2.id]
      expect(dmg ? `${dmg.fail}: ${dmg.reason}` : "intact").toBe("short: voltage 100.00 V exceeds the 4.00 V rating")
      expect(s2.mcus[dd2.id].halted ?? "running").toBe(
        "fault at 0x" + (s2.mcus[dd2.id].pc >>> 0).toString(16).padStart(8, "0") + ": burnt out: voltage 100.00 V exceeds the 4.00 V rating",
      )
    })

    // The dead die shorts its supply, and a bench supply into a short trips.
    it("trips the +100 V supply into the shorted die", () => {
      const railDmg = s2.damage[rail.id]
      expect(railDmg ? railDmg.reason.replace(/[\d.]+ kA/, "…") : "intact").toBe("current … exceeds the 1.00 A rating")
    })

    it("damages nothing else", () => expect(Object.keys(s2.damage)).toHaveLength(2))
  })
})

describe("lab-one variant 1, a running light on the Open746I-C", () => {
  const LEDS = ["LED1", "LED2", "LED3", "LED4"]
  const LED_PADS = ["P21-27", "P21-26", "P19-1", "P18-7"]
  const DWELL_S = 1.001
  const DWELL_TOLERANCE_S = 1e-5

  const doc = lab1RunningLight.build(GRID)
  const u = doc.objects.find((o) => o.def === "open746i-c")!
  u.props = { ...u.props, firmware: "lab1-running-light.elf", firmwareData: exampleBase64("lab1-running-light.elf") }

  const loop = new SimLoop()
  const store = new LogicStore()
  let clock = 0
  const advance = (to: number) => {
    loop.advance(to)
    const s = loop.snapshot()
    if (s?.logic) store.push(s.logic, s.traceProbes)
  }
  const run = (seconds: number) => {
    const end = clock + seconds * 1000
    while (clock < end) {
      clock = Math.min(end, clock + 30)
      advance(clock)
    }
  }
  const ledStr = (s: Snapshot) => LEDS.map((l) => (s.parts[partKey(u.id, l)]?.on ? "●" : "○")).join("")
  const leds = () => ledStr(loop.snapshot()!)

  /** Press a joystick position and let go of it: the firmware acts 20 ms into the press. */
  const tap = (part: string) => {
    loop.setParts({ [partKey(u.id, part)]: { pressed: true } })
    run(0.05)
    loop.setParts({})
    run(0.05)
  }

  /** Simulated seconds until the LEDs read `want`, stopping there, or NaN when they never do within `within` s. */
  const until = (want: string, within: number) => {
    const started = loop.snapshot()!.time
    const end = clock + within * 1000
    while (clock < end) {
      clock = Math.min(end, clock + 30)
      advance(clock)
      const s = loop.snapshot()!
      if (ledStr(s) === want) return s.time - started
    }
    return NaN
  }

  it("starts on LED1 and then follows the joystick: C, the centre, A, B, D and A to its longest dwell", { tags: ["slow"] }, () => {
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setProbes(LED_PADS.map((pad) => ({ id: pad, a: pinKey(u.id, pad), b: null })))
    loop.setLogic(true)
    loop.setRunning(true)
    advance(clock)
    run(0.1)

    const st = loop.snapshot()!.mcus[u.id]
    expect.soft(st?.firmware ?? "none", "boot: MCU loaded").toBe("lab1-running-light.elf")
    expect.soft(st?.halted, "boot: halted").toBeFalsy()
    expect.soft(st?.running, "boot: core running").toBe(true)
    expect.soft(st?.sysclk ?? 0, "boot: SYSCLK = HSE 8 MHz / 4 × 50 / 2").toBe(50e6)

    expect.soft(leds(), "boot: after boot").toBe("●○○○")
    run(2.5)
    expect.soft(leds(), "boot: after 2.5 s").toBe("●○○○")

    tap("JOY_C")
    expect.soft(until("○●○○", 1.5), "C: LED2 after").toBeNear(1.0, 0.1)
    expect.soft(until("○○●○", 1.5), "C: LED3 after another").toBeNear(1.0, 0.1)
    expect.soft(until("○○○●", 1.5), "C: LED4 after another").toBeNear(1.0, 0.1)
    expect.soft(until("●○○○", 1.5), "C: back to LED1 after another").toBeNear(1.0, 0.1)

    const from = loop.snapshot()!.time
    run(4.5)
    const rises = LED_PADS.flatMap((pad) => {
      const e = store.edges(pad)!
      return Array.from({ length: e.count }, (_, i) => i).filter((i) => e.levels[i] === 1 && e.times[i] > from).map((i) => e.times[i])
    }).sort((a, b) => a - b)
    expect.soft(rises.length, "C").toBeGreaterThanOrEqual(4)
    for (let k = 1; k < rises.length; k++) expect.soft(rises[k] - rises[k - 1], `C: dwell ${k}`).toBeNear(DWELL_S, DWELL_TOLERANCE_S)

    tap("JOY_CTR")
    run(2.5)
    expect.soft(leds(), "centre").toBe("●○○○")

    tap("JOY_A")
    tap("JOY_B")
    expect.soft(until("○○○●", 3), "A and B: LED4 after 2 s, not 1").toBeNear(2.0, 0.15)
    expect.soft(until("○○●○", 3), "A and B: LED3 after another 2 s").toBeNear(2.0, 0.15)

    tap("JOY_D")
    tap("JOY_D")
    tap("JOY_D")
    expect.soft(Number.isNaN(until("○●○○", 2)), "D: LED2 never arrives").toBe(false)
    expect.soft(until("●○○○", 2), "D: LED1 after another 1 s").toBeNear(1.0, 0.15)

    tap("JOY_CTR")
    for (let i = 0; i < 6; i++) tap("JOY_A")
    tap("JOY_C")
    expect.soft(until("○●○○", 6.5), "A five times").toBeNear(5.0, 0.15)
  })
})
