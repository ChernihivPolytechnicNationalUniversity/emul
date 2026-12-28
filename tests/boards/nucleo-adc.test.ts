/**
 * The "Nucleo ADC and DAC" example co-simulated: the ADC samples the wiper's net voltage out of the
 * solver, the PWM duty follows the pot, the DAC's sine drives a real LED load through the field.
 */
import { beforeAll, describe, expect, it } from "vitest"
import { GRID } from "@/schematic/geometry"
import { nucleoAdc } from "@/schematic/examples"
import { partKey, pinKey } from "@/schematic/types"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { variableOn } from "../lib/core-on"
import { exampleBase64 } from "../lib/firmware"

describe("Nucleo ADC and DAC", () => {
  const doc = nucleoAdc.build(GRID)
  const u = doc.objects.find((o) => o.def === "nucleo-f429zi")!
  const pot = doc.objects.find((o) => o.def === "potentiometer")!
  const led = doc.objects.find((o) => o.def === "led")!
  u.props = { ...u.props, firmware: "nucleo-adc.elf", firmwareData: exampleBase64("nucleo-adc.elf") }

  const loop = new SimLoop()
  let clock = 0
  const dacTrace: number[] = []
  function run(seconds: number) {
    const end = clock + seconds * 1000
    while (clock < end) {
      clock = Math.min(end, clock + 2)
      loop.advance(clock)
      dacTrace.push(loop.snapshot()!.pinVoltage[pinKey(u.id, "CN7-17")])
    }
  }
  const word = (name: string) => variableOn(loop, u.id, name)
  let snap: Snapshot
  let ld1 = 0

  beforeAll(() => {
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    loop.advance(clock)
    run(0.1)
    snap = loop.snapshot()!
  })

  it("reads the wiper, dims LD1 by it, follows it turned up, and drives an LED with the DAC's sine", () => {
    expect.soft(snap.mcus[u.id].running, "at 70 %: core running").toBe(true)
    expect.soft(word("errors"), "at 70 %: no HAL errors").toBe(0)
    expect.soft(snap.pinVoltage[pinKey(u.id, "CN9-1")], "at 70 %: 0.99 V on A0").toBeNear(0.99, 0.02)
    expect.soft(word("adcValue"), "at 70 %: ADC counts").toBeNear(1229, 15)
    // The averaged current (linear in light for the AlGaInP die), not the drawn Stevens brightness.
    ld1 = snap.parts[partKey(u.id, "LD1")]?.amps ?? 0
    expect.soft(ld1, "at 70 %: LD1 dimmed (30 % duty)").toBeGreaterThan(0.24e-3)
    expect.soft(ld1, "at 70 %: LD1 dimmed (30 % duty)").toBeLessThan(1.2e-3)

    pot.props = { ...pot.props, pos: "0.1" }
    loop.setDoc(doc)
    run(0.1)
    snap = loop.snapshot()!
    expect.soft(snap.pinVoltage[pinKey(u.id, "CN9-1")], "turned up: A0 now near 2.97 V").toBeNear(2.97, 0.03)
    expect.soft(word("adcValue"), "turned up: ADC follows").toBeNear(3686, 20)
    expect.soft(snap.parts[partKey(u.id, "LD1")]?.amps ?? 0, "turned up: LD1 brighter").toBeGreaterThan(ld1)

    const recent = dacTrace.slice(-50)
    // 100 Ω of DAC output resistance into 1 kΩ + LED drops the peak a little.
    expect.soft(Math.max(...recent), "DAC: DAC pin swings up to ~3.15 V").toBeNear(3.15, 0.1)
    expect.soft(Math.min(...recent), "DAC: and down to ~0 V").toBeNear(0, 0.15)
    const glow = snap.parts[partKey(led.id, "LED")]?.level ?? 0
    expect.soft(glow, "DAC: the LED glows dimly (average of the sine)").toBeGreaterThan(0.02)
    expect.soft(glow, "DAC: the LED glows dimly (average of the sine)").toBeLessThan(0.6)
    expect.soft(snap.mcus[u.id].unmodelled.length, "DAC: nothing unmodelled").toBe(0)
  })
})
