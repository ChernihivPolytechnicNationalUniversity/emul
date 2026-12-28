/**
 * The "Nucleo rotary encoder" example co-simulated: a KY-040 on TIM4 in encoder mode (x4,
 * PD12/PD13), a detent being a full quadrature cycle through the module's own 10 kΩ pull-ups
 * to the board's +3V3. Turned +3 detents the firmware counts 12 edges and prints each step on
 * the VCP; turned back to −2 it counts down; pressing the shaft (SW, the pad's pull-up) zeroes it.
 * The same with contact bounce on: x4 counting cancels the bounce of each contact, and the
 * firmware's 20 ms quiet window takes the press and the release as one press.
 */
import { beforeAll, describe, expect, it } from "vitest"
import { GRID } from "@/schematic/geometry"
import { nucleoEncoder } from "@/schematic/examples/encoder"
import { partKey, pinKey, type PartState, type Schematic } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { ticking } from "../lib/run-bench"
import { variableOn } from "../lib/core-on"
import { exampleBase64 } from "../lib/firmware"

describe.each(["off", "on"])("Nucleo rotary encoder, bounce %s", (bounce) => {
  const doc: Schematic = nucleoEncoder.build(GRID)
  const u = doc.objects.find((o) => o.def === "nucleo-f429zi")!
  const ky = doc.objects.find((o) => o.def === "ky-040")!
  const term = doc.objects.find((o) => o.def === "serial-terminal")!
  ky.props = { ...ky.props, bounce }
  u.props = { ...u.props, firmware: "nucleo-encoder.elf", firmwareData: exampleBase64("nucleo-encoder.elf") }

  const loop = new SimLoop()
  const run = ticking(loop, 10)
  const word = (name: string) => variableOn(loop, u.id, name) | 0
  const lines = () => loop.snapshot()!.terminals[term.id].text.split("\r\n").filter(Boolean)
  const volts = (pin: string) => loop.snapshot()!.pinVoltage[pinKey(ky.id, pin)] ?? 0
  let parts: Record<string, PartState> = {}
  const set = (part: string, state: PartState) => {
    parts = { ...parts, [partKey(ky.id, part)]: state }
    loop.setParts(parts)
  }

  beforeAll(() => {
    parts = { ...doc.parts }
    loop.setDoc(doc)
    loop.setParts(parts)
    loop.setRunning(true)
    loop.advance(0)
    run(0.05)
  })

  it("counts the shaft's detents both ways, prints each, and zeroes on a press", () => {
    expect.soft(loop.snapshot()!.mcus[u.id].running, "at rest").toBe(true)
    expect.soft(volts("CLK"), "at rest").toBeNear(3.3, 0.1)
    expect.soft(volts("DT"), "at rest").toBeNear(3.3, 0.1)
    expect.soft(volts("SW"), "at rest").toBeGreaterThan(2.5)
    expect.soft(word("rawCount"), "at rest").toBe(0)
    expect.soft(lines(), "at rest").toEqual([])

    set("SHAFT", { turns: 3 })
    run(0.25)
    expect.soft(word("rawCount"), "three detents on").toBe(12)
    expect.soft(word("detents"), "three detents on").toBe(3)
    expect.soft(lines(), "three detents on").toEqual(["pos 1", "pos 2", "pos 3"])

    set("SHAFT", { turns: -2 })
    run(0.35)
    expect.soft(word("rawCount"), "back to −2").toBe(-8)
    expect.soft(word("detents"), "back to −2").toBe(-2)
    expect.soft(lines().slice(3), "back to −2").toEqual(["pos 2", "pos 1", "pos 0", "pos -1", "pos -2"])

    set("PUSH", { pressed: true })
    run(0.05)
    set("PUSH", { pressed: false })
    run(0.05)
    expect.soft(word("presses"), "pressed").toBe(1)
    expect.soft(word("rawCount"), "pressed").toBe(0)
    expect.soft(word("detents"), "pressed").toBe(0)
    expect.soft(lines().at(-1), "pressed").toBe("pos 0")
    expect.soft(lines(), "pressed").toHaveLength(9)
    expect.soft(loop.snapshot()!.pinVoltage[pinKey(u.id, "CN10-31")], "pressed: LD1 (PB0) toggled 9 times: on").toBeGreaterThan(2.5)
    expect.soft(word("errors"), "pressed").toBe(0)
    expect.soft(loop.snapshot()!.terminals[term.id].framingErrors, "pressed").toBe(0)
  })
})
