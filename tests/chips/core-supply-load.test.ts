/**
 * The supply current an AVR or PIC core puts on the circuit: the loop takes it as a resistor of
 * VDD(nominal) / idd between the part's supply pins. Its current at the rail's voltage V is the
 * datasheet's figure at V (ATmega328P Table 29-8 scaled with the clock and VCC; PIC16F628A D012A by VDD), and
 * it does not move with a step's ripple on the rail: a resistor that changes every step makes the
 * circuit be solved again every step.
 */
import { describe, expect, it } from "vitest"
import { ATMEGA328P } from "@/mcu/avr/chip"
import { PIC16F628A } from "@/mcu/pic/chip"
import type { ClockSource } from "@/mcu/periph/rcc"
import { AvrCore } from "@/sim/avr-core"
import { PicCore } from "@/sim/pic-core"
import { STM32F405RG } from "@/mcu/chip"
import { LocalCore } from "@/sim/core-host"
import { DT } from "@/sim/speeds"
import { rjmp } from "../lib/avr-asm"
import { buffer, example } from "../lib/firmware"

type Core = AvrCore | PicCore | LocalCore

/** `steps` steps at `volts(step)`, the loop's way: supply, run, read the load. */
function run(core: Core, steps: number, volts: (step: number) => number) {
  const loads: number[] = []
  for (let k = 0; k < steps; k++) {
    core.setSupply(volts(k))
    core.runUntil(core.time + DT)
    loads.push(core.supplyCurrent())
  }
  return loads
}

const changes = (xs: number[]) => xs.reduce((n, x, i) => n + (i > 0 && x !== xs[i - 1] ? 1 : 0), 0)

function avr(hz = 16e6) {
  const core = new AvrCore(ATMEGA328P)
  core.setClockSources({ hz, kind: "crystal" } as ClockSource)
  core.load(buffer(example("avr-blink.elf")), "avr-blink.elf")
  return core
}

function f405() {
  const image = buffer(example("adc-idle.elf")).slice(0)
  new DataView(image).setUint32(0x1000, 0x20020000, true)
  new DataView(image).setUint16(0x11ac, 0xbf00, true)
  const core = new LocalCore(STM32F405RG)
  core.load(image, "busy.elf")
  return core
}

function pic() {
  const core = new PicCore(PIC16F628A)
  core.load(buffer(example("pic-blink.hex")), "pic-blink.hex")
  return core
}

describe("the supply current a core puts on the circuit", () => {
  for (const [name, make] of [
    ["ATmega328P", () => avr()],
    ["PIC16F628A", pic],
    ["STM32F405RG", f405],
  ] as const) {
    it(`${name}: 50 mV of ripple every other step does not move the resistor`, () => {
      const core = make()
      const volts = name === "STM32F405RG" ? 3.3 : 5
      run(core, 10000, () => volts)
      const loads = run(core, 2500, (k) => (k % 2 ? volts - 0.05 : volts))
      expect(changes(loads), "changes of the load over 50 ms of ripple").toBeLessThanOrEqual(2)
      expect(loads.at(-1)! > 0, `${name} ${make.name}`).toBe(true)
    })
  }

  it("ATmega328P at 4 MHz and 3 V: the resistor draws Table 29-8's 1.7 mA", () => {
    const core = avr(4e6)
    core.mcu.cpu.flash.set(rjmp(-1), 0) // awake all the time: the row is for active mode
    core.mcu.cpu.invalidate()
    const loads = run(core, 10000, () => 3)
    const drawn = (3 * loads.at(-1)!) / ATMEGA328P.electrical.vdd
    // The model scales the table's 8 MHz, 5 V row by clock and VCC; its own 4 MHz row lies 8 % above that.
    expect(drawn * 1e3).toBeNear(1.7, 0.17)
  })

  it("PIC16F628A at 3.0 V on INTOSC, never asleep: the resistor draws D012A's 565 µA", () => {
    const core = pic()
    const loads = run(core, 10000, () => 3)
    const drawn = (3 * loads.at(-1)!) / PIC16F628A.electrical.vdd
    expect(drawn).toBeCloseTo(565e-6, 6)
  })
})
