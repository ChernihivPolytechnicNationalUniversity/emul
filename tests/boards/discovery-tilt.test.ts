/**
 * The "Discovery tilt" example on the board model with each accelerometer the MB997 has carried:
 * the firmware tells the LIS302DL (rev A/B) from the LIS3DSH (rev C–E) by WHO_AM_I over SPI1, reads
 * X/Y/Z in mg, and lights the LED on the side the board tips to as Roll/Pitch change.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { discoveryTilt } from "@/schematic/examples/discovery"
import { GRID } from "@/schematic/geometry"
import { partKey } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { variableOn } from "../lib/core-on"
import { FIRMWARE } from "../lib/firmware"

const ELF = readFileSync(join(FIRMWARE, "prebuilt", "discovery-tilt.U1.elf")).toString("base64")
describe.each([
  ["lis302dl", 0x3b, 18],
  ["lis3dsh", 0x3f, 1],
] as const)("Discovery tilt with the %s", (accel, id, lsbMg) => {
  const doc = discoveryTilt.build(GRID)
  const u = doc.objects.find((o) => o.def === "stm32f4-discovery")!
  u.props = { ...u.props, accel, roll: "0", pitch: "0", firmwareData: ELF }
  const loop = new SimLoop()
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  let clock = 0
  const run = (s: number) => {
    const end = clock + s * 1000
    while (clock < end) loop.advance((clock = Math.min(end, clock + 10)))
  }
  const mg = () => [0, 1, 2].map((i) => variableOn(loop, u.id, "accel_mg", { index: i }) | 0)
  const lit = () => ["LD3", "LD4", "LD5", "LD6"].filter((ld) => loop.snapshot()!.parts[partKey(u.id, ld)]?.on)
  const tilt = (roll: number, pitch: number) => {
    u.props = { ...u.props, roll: String(roll), pitch: String(pitch) }
    loop.setDoc(doc)
    run(0.3)
  }

  it("reads its ID and 1 g lying flat, and lights the LED on the side it is tipped to", () => {
    run(0.5)
    expect.soft(loop.snapshot()!.mcus[u.id].halted, "flat").toBeNull()
    expect.soft(variableOn(loop, u.id, "who_am_i", { bytes: 1 }), "flat").toBe(id)
    const [x, y, z] = mg()
    expect.soft(Math.abs(x), "flat").toBeLessThanOrEqual(lsbMg)
    expect.soft(Math.abs(y), "flat").toBeLessThanOrEqual(lsbMg)
    expect.soft(z, "flat").toBeGreaterThan(1000 - 2 * lsbMg)
    expect.soft(z, "flat").toBeLessThan(1000 + 2 * lsbMg)
    expect.soft(lit(), "flat").toEqual([])

    tilt(30, 0)
    expect.soft(mg()[1], "rolled 30°").toBeGreaterThan(500 - 2 * lsbMg)
    expect.soft(mg()[1], "rolled 30°").toBeLessThan(500 + 2 * lsbMg)
    expect.soft(lit(), "rolled 30°").toEqual(["LD3"])

    tilt(-30, 0)
    expect.soft(lit(), "rolled −30°, then pitched").toEqual(["LD6"])
    tilt(0, 30)
    expect.soft(mg()[0], "rolled −30°, then pitched").toBeLessThan(-500 + 2 * lsbMg)
    expect.soft(lit(), "rolled −30°, then pitched").toEqual(["LD4"])
    tilt(0, -30)
    expect.soft(lit(), "rolled −30°, then pitched").toEqual(["LD5"])
  })
})
