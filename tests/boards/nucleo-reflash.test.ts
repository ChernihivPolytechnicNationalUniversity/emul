/**
 * A new image on a running board: Compile while the simulation runs. The core must start over
 * on the new program (time from 0, instructions from 0) while the bench keeps its time — and,
 * in a worker, must actually be asked to run again. Both core arrangements are checked, and so
 * is the first image on a board that has been running without one (an example's sources
 * compiled on a live bench): the core must start the same way.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { GRID } from "@/schematic/geometry"
import { builder } from "@/schematic/builder"
import { nucleoBlink } from "@/schematic/examples"
import { partKey, type Schematic } from "@/schematic/types"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { spawnNodeCore } from "../../scripts/lib/core-threads"
import { ticking } from "../lib/run-bench"
import { exampleBase64 } from "../lib/firmware"

const booted = async (loop: SimLoop) => {
  while (loop.booting) await new Promise((r) => setTimeout(r, 0))
}

function bench(workers: boolean, firmware: string) {
  const doc = nucleoBlink.build(GRID)
  const u = doc.objects.find((o) => o.def === "nucleo-f429zi")!
  u.props = { ...u.props, firmware, firmwareData: firmware ? exampleBase64(firmware) : "" }
  const loop = new SimLoop()
  let spawned = 0
  if (workers)
    loop.spawnCore = () => {
      spawned++
      return spawnNodeCore()
    }
  const run = ticking(loop)
  const start = async () => {
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    await booted(loop)
  }
  const flash = async (name: string) => {
    u.props = { ...u.props, firmware: name, firmwareData: exampleBase64(name) }
    loop.setDoc({ ...doc, objects: doc.objects.map((o) => (o.id === u.id ? { ...o, props: { ...u.props } } : o)) } satisfies Schematic)
    await booted(loop)
  }
  return { loop, u, run, start, flash, spawned: () => spawned }
}

describe.each([
  ["this thread", false],
  ["a worker thread", true],
])("nucleo-reflash: a new image while blink runs, the core in %s", (_, workers) => {
  const b = bench(workers, "nucleo-blink.elf")
  const status = (snap: Snapshot) => snap.mcus[b.u.id]!
  let before: Snapshot
  let after: Snapshot

  beforeAll(async () => {
    await b.start()
    b.run(1.5)
    before = b.loop.snapshot()!
    await b.flash("nucleo-square.elf")
    b.run(1.0)
    after = b.loop.snapshot()!
  })
  afterAll(() => b.loop.dispose())

  it("starts the core over on the new image, while the bench keeps its time", () => {
    expect(b.spawned() > 0, "the core is where it was asked").toBe(workers)
    expect(status(before)).toMatchObject({ running: true, firmware: "nucleo-blink.elf" })
    expect(status(before).instructions).toBeGreaterThan(1e5)
    const now = status(after)
    expect(now).toMatchObject({ running: true, firmware: "nucleo-square.elf" })
    expect(now.time, "a second on the new image, from 0").toBeNear(1, 0.5)
    expect(now.instructions, "counted from the reset").toBeGreaterThan(1e5)
    expect(now.instructions, "counted from the reset").toBeLessThan(status(before).instructions * 3)
    expect(after.time).toBeGreaterThan(before.time + 0.9)
  })

  it("is still running half a second later", () => {
    b.run(0.5)
    const s2 = status(b.loop.snapshot()!)
    expect(s2.running).toBe(true)
    expect(s2.time).toBeGreaterThan(status(after).time + 0.4)
  })
})

describe.each([
  ["this thread", false],
  ["a worker thread", true],
])("nucleo-reflash: the first image on a live board, the core in %s", (_, workers) => {
  const b = bench(workers, "")
  let before: Snapshot
  let after: Snapshot

  beforeAll(async () => {
    await b.start()
    b.run(1.0)
    before = b.loop.snapshot()!
    await b.flash("nucleo-blink.elf")
    b.run(1.0)
    after = b.loop.snapshot()!
  })
  afterAll(() => b.loop.dispose())

  it("has no core before the image, and runs from its reset after it", () => {
    expect(b.spawned() > 0, "the core is where it was asked").toBe(workers)
    expect(before.mcus[b.u.id]).toBeUndefined()
    const now = after.mcus[b.u.id]!
    expect(now).toMatchObject({ running: true, firmware: "nucleo-blink.elf" })
    expect(now.time).toBeGreaterThan(0.5)
    expect(now.instructions).toBeGreaterThan(1e5)
  })
})

/** A board, or a bare chip on 5 V, on `first`, then on `second` with its supply kept: the word at `addr` before and after. */
async function acrossANewImage(def: string, [first, second]: [string, string], addr: number, workers = false) {
  const { doc, place, wire } = builder(GRID)
  const board = place(def, 0, 0, { firmware: first, firmwareData: exampleBase64(first) })
  if (def === "atmega328p") {
    const supply = place("supply", 60, 0, { voltage: "5 V", imax: "1 A" })
    for (const pin of ["VCC", "AVCC"]) wire(supply, "V", board, pin)
    wire(supply, "GND", board, "GND")
  } else doc.parts[partKey(board.id, "USB")] = { on: true }
  const loop = new SimLoop()
  if (workers) loop.spawnCore = spawnNodeCore
  let clock = 0
  const word = async () => {
    await booted(loop)
    for (const end = clock + 300; clock < end; ) loop.advance((clock += 30))
    const { memory } = (await loop.inspect(board.id, { ranges: [{ addr, size: 4 }] }))!
    return new DataView(memory[0].bytes.buffer, memory[0].bytes.byteOffset).getUint32(0, true)
  }
  try {
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    loop.advance(0)
    const before = await word()
    loop.setDoc({ ...doc, objects: doc.objects.map((o) => (o.id === board.id ? { ...o, props: { ...o.props, firmware: second, firmwareData: exampleBase64(second) } } : o)) })
    return [before, await word()]
  } finally {
    loop.dispose()
  }
}

describe("nucleo-reflash: what a new image leaves of a board that keeps its supply", () => {
  // RM0385 §5.1.3: only BDRST, or VDD and VBAT both gone, reset the backup domain.
  it.each([["this thread", false], ["a worker thread", true]])("the STM32's backup registers, the core in %s", async (_, workers) => {
    const RTC_BKP0R = 0x40002850
    expect(await acrossANewImage("open746i-c", ["open746-backup.elf", "open746-capture.elf"], RTC_BKP0R, workers)).toEqual([0xa5c3001f, 0xa5c3001f])
  })

  // DS40002061 §11.9.1: EXTRF of MCUSR is set by a reset from the RESET pin, as a programmer's is.
  it("the AVR is told of a reset from outside, not only of its power-on", async () => {
    const MCUSR = 0x800000 + 0x54
    const [before, after] = await acrossANewImage("atmega328p", ["avr-blink.elf", "avr-adc.elf"], MCUSR)
    expect([before & 0x0f, after & 0x0f]).toEqual([0x01, 0x03])
  })
})
