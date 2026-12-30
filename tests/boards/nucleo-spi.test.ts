/**
 * The "Nucleo SPI link" example co-simulated: two cores in lockstep, the SPI1 master on U1
 * clocking bytes into the SPI4 slave on U2 over the field's wires, and the slave's replies
 * coming back within the same frame.
 */
import { beforeAll, describe, expect, it } from "vitest"
import { GRID } from "@/schematic/geometry"
import { nucleoSpi } from "@/schematic/examples"
import { pinKey } from "@/schematic/types"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { variableOn } from "../lib/core-on"
import { exampleBase64 } from "../lib/firmware"
import { started } from "../lib/run-bench"

describe("Nucleo SPI link", () => {
  const doc = nucleoSpi.build(GRID)
  const u1 = doc.objects.find((o) => o.props?.ref === "U1")!
  const u2 = doc.objects.find((o) => o.props?.ref === "U2")!
  u1.props = { ...u1.props, firmware: "nucleo-spi-master.elf", firmwareData: exampleBase64("nucleo-spi-master.elf") }
  u2.props = { ...u2.props, firmware: "nucleo-spi-slave.elf", firmwareData: exampleBase64("nucleo-spi-slave.elf") }

  const loop = new SimLoop()
  const word = (board: string, name: string) => variableOn(loop, board, name)
  const log = (board: string, n: number) => Array.from({ length: n }, (_, index) => variableOn(loop, board, "rxLog", { bytes: 1, index }).toString(16)).join(" ")
  let snap: Snapshot

  beforeAll(() => {
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    let clock = 0
    loop.advance(clock)
    while (clock < 100) {
      clock = Math.min(100, clock + 30)
      loop.advance(clock)
    }
    snap = loop.snapshot()!
  })

  it("runs both cores with nothing unmodelled", () => {
    expect(snap.mcus[u1.id].running, "master").toBe(true)
    expect(snap.mcus[u2.id].running, "slave").toBe(true)
    expect(snap.mcus[u1.id].unmodelled.length + snap.mcus[u2.id].unmodelled.length).toBe(0)
  })

  it("moves every byte the master sends", () => {
    expect.soft(word(u1.id, "count"), "bytes sent by the master").toBeNear(9, 1)
    expect.soft(word(u2.id, "count"), "bytes received by the slave").toBe(word(u1.id, "count"))
    expect.soft(word(u1.id, "errors"), "master HAL errors").toBe(0)
    expect.soft(word(u2.id, "errors"), "slave HAL errors").toBe(0)
  })

  it("logs the same bytes on both sides", () => {
    expect.soft(log(u2.id, 6), "slave's log").toBe("a0 a1 a2 a3 a4 a5")
    expect.soft(log(u1.id, 6), "master's log").toBe("50 51 52 53 54 55")
  })

  it("idles SCK low and chip select high on the wires", () => {
    expect.soft(snap.pinVoltage[pinKey(u1.id, "CN7-10")], "SCK").toBeLessThan(0.5)
    expect.soft(snap.pinVoltage[pinKey(u2.id, "CN9-16")], "chip select").toBeGreaterThan(3)
  })

  it("moves nothing while the slave's ground is not wired", () => {
    const apart = structuredClone(doc)
    const grounds = new Set(apart.objects.filter((o) => o.def === "ground" && o.x > u1.x).map((o) => o.id))
    expect(grounds.size).toBe(1)
    apart.objects = apart.objects.filter((o) => !grounds.has(o.id))
    const alone = started(apart)
    alone.run(0.1)
    expect.soft(variableOn(alone.loop, u1.id, "count"), "sent by the master").toBeNear(9, 1)
    expect.soft(variableOn(alone.loop, u2.id, "count"), "received by the slave").toBe(0)
  })
})
