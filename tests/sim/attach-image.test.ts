import { readFileSync } from "node:fs"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { withoutDebug } from "emul-shared/elf"
import { GRID } from "@/schematic/geometry"
import { nucleoBlink } from "@/schematic/examples"
import { nanoDimmer } from "@/schematic/examples/nano-dimmer"
import { espKnob } from "@/schematic/examples/esp8266"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { spawnNodeCore } from "../../scripts/lib/core-threads"
import { PREBUILT_DIR } from "../../scripts/lib/prebuilt"

describe.each([
  ["STM32", "this thread", nucleoBlink, "nucleo-f429zi", false],
  ["STM32", "a worker thread", nucleoBlink, "nucleo-f429zi", true],
  ["Arduino Nano", "this thread", nanoDimmer, "arduino-nano", false],
  ["Arduino Nano", "a worker thread", nanoDimmer, "arduino-nano", true],
  ["ESP8266", "this thread", espKnob, "nodemcu-devkit", false],
  ["ESP8266", "a worker thread", espKnob, "nodemcu-devkit", true],
] as const)("debug information arriving on a running %s, core in %s", (_, __, example, board, workers) => {
  const full = readFileSync(join(PREBUILT_DIR, `${example.id}.U1.elf`))
  const slim = Buffer.from(withoutDebug(full)!)
  const doc = example.build(GRID)
  const id = doc.objects.find((o) => o.def === board)!.id
  const withImage = (image: Buffer) => ({ ...doc, objects: doc.objects.map((o) => (o.id === id ? { ...o, props: { ...o.props, firmware: "firmware.elf", firmwareData: image.toString("base64") } } : o)) })
  const loop = new SimLoop()
  if (workers) loop.spawnCore = () => spawnNodeCore()
  let clock = 0
  const run = (seconds: number) => {
    const end = clock + seconds * 1000
    while (clock < end) loop.advance((clock = Math.min(end, clock + 30)))
  }
  let before: Snapshot
  let after: Snapshot
  beforeAll(async () => {
    loop.setDoc(withImage(slim))
    loop.setParts(doc.parts)
    loop.setRunning(true)
    while (loop.booting) await new Promise((r) => setTimeout(r, 10))
    run(1)
    before = loop.snapshot()!
    loop.setDoc(withImage(full))
    run(0.5)
    after = loop.snapshot()!
  })
  afterAll(() => loop.dispose())

  it("runs the program without it", () => expect(before.mcus[id]!.instructions).toBeGreaterThan(1e5))

  it("does not start the program over", () => {
    expect(after.mcus[id]!.running).toBe(true)
    expect(after.mcus[id]!.time).toBeGreaterThan(before.mcus[id]!.time + 0.4)
    expect(after.mcus[id]!.instructions).toBeGreaterThan(before.mcus[id]!.instructions)
  })
})
