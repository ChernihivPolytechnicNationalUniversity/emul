/**
 * The "Nucleo timers and PWM" example co-simulated: LD1 dimmed by TIM3 reads as a steady
 * brightness that follows the duty, the external LED on D6 sees TIM1's 20 kHz PWM, and TIM4
 * measures LD1's PWM through the wire from D33 to D26.
 */
import { beforeAll, describe, expect, it } from "vitest"
import { GRID } from "@/schematic/geometry"
import { nucleoPwm } from "@/schematic/examples"
import { partKey, pinKey } from "@/schematic/types"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { exampleBase64 } from "../lib/firmware"

describe("Nucleo timers and PWM", () => {
  const doc = nucleoPwm.build(GRID)
  const u = doc.objects.find((o) => o.def === "nucleo-f429zi")!
  const led = doc.objects.find((o) => o.def === "led")!
  u.props = { ...u.props, firmware: "nucleo-pwm.elf", firmwareData: exampleBase64("nucleo-pwm.elf") }

  const loop = new SimLoop()
  let clock = 0
  function run(seconds: number, sample?: (s: Snapshot) => void, everyMs = 30) {
    const end = clock + seconds * 1000
    while (clock < end) {
      clock = Math.min(end, clock + everyMs)
      loop.advance(clock)
      if (sample) sample(loop.snapshot()!)
    }
  }
  // The current the eye averages (light is linear in it for these AlGaInP dies; the drawn brightness is its Stevens power).
  const ld1 = () => loop.snapshot()!.parts[partKey(u.id, "LD1")]!.amps!
  const ext = () => loop.snapshot()!.parts[partKey(led.id, "LED")]!.amps!
  // LD1: 3.3 V through 510 Ω into a green LED ≈ 2.4 mA at 100 %; at 10 % duty a tenth of it.
  const full = (3.3 - 2.1) / 510

  beforeAll(() => {
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    loop.advance(clock)
    run(0.06)
  })

  it("dims LD1 and the outside LED by its duties, follows the ramp, and lights LD2 steadily", () => {
    const st = loop.snapshot()!.mcus[u.id]
    expect.soft(st.halted, "core").toBeFalsy()
    expect.soft(st.running, "core").toBe(true)
    expect.soft(st.unmodelled.map((b) => b.block), "core").toEqual([])

    expect.soft(ld1(), "at the start: LD1").toBeNear(full * 0.1, 0.16e-3)
    expect.soft(ext(), "at the start: external LED (TIM1, 330 Ω)").toBeNear(((3.3 - 2.1) / 330) * 0.3, 0.24e-3)

    const d6 = loop.snapshot()!.pinVoltage[pinKey(u.id, "CN10-4")]
    expect.soft(d6 < 0.3 || d6 > 3.0, `D6, a 20 kHz PWM: D6 at ${d6} V`).toBe(true)

    for (const duty of [20, 30, 40, 50]) {
      run(0.1)
      expect.soft(ld1(), `ramp: ${duty} %`).toBeNear((full * duty) / 100, 0.24e-3)
    }

    // LD2 (blue, 330 Ω) is toggled at 200 Hz by the TIM2 interrupt: a 100 Hz square the eye sees as half brightness.
  const ld2: number[] = []
    run(0.1, (s) => ld2.push(s.parts[partKey(u.id, "LD2")]!.level), 1)
    const mean = ld2.reduce((a, b) => a + b, 0) / ld2.length
    expect.soft(mean, "LD2: lit").toBeGreaterThan(0.03)
    expect.soft((Math.max(...ld2) - Math.min(...ld2)) / mean, "LD2: steady at every phase of the 100 Hz square, not strobing").toBeLessThan(0.01)
  })
})
