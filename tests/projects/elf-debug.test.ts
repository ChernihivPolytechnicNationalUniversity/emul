import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import { isWithoutDebug, withoutDebug } from "emul-shared/elf"
import { EM_ARM, EM_AVR, EM_XTENSA, elfAllocRanges, elfSections, parseElf } from "@/mcu/elf"
import { nucleoBlink } from "@/schematic/examples"
import { espKnob } from "@/schematic/examples/esp8266"
import { nanoDimmer } from "@/schematic/examples/nano-dimmer"
import { GRID } from "@/schematic/geometry"
import { SimLoop } from "@/sim/loop"
import { spawnNodeCore } from "../../scripts/lib/core-threads"
import { PREBUILT_DIR } from "../../scripts/lib/prebuilt"

const parsed = (b: Uint8Array) => parseElf(b.slice().buffer as ArrayBuffer, [EM_ARM, EM_AVR, EM_XTENSA])
const imageOf = (file: string) => new Uint8Array(readFileSync(join(PREBUILT_DIR, file)))
const images = readdirSync(PREBUILT_DIR).filter((f) => f.endsWith(".elf")).map((name) => {
  const full = imageOf(name)
  return { name, full, slim: withoutDebug(full)! }
})

describe("the image a board runs on before its debug information arrives", () => {
  it("keeps the program and the symbols of every prebuilt image", () => {
    expect(images.length).toBeGreaterThan(0)
    for (const { name, full, slim } of images) {
      const [was, is] = [parsed(full), parsed(slim)]
      const kept = ({ machine, entry, segments, symbols, mapping }: typeof was) => ({ machine, entry, segments, symbols, mapping })
      expect.soft(kept(is), name).toEqual(kept(was))
      expect.soft(elfAllocRanges(slim), name).toEqual(elfAllocRanges(full))
      expect.soft(isWithoutDebug(slim, full), name).toBe(true)
    }
  })

  it("has no debug section left to take off", () => {
    for (const { name, slim } of images) {
      expect.soft([...elfSections(slim).keys()].filter((k) => k.startsWith(".debug_")), name).toEqual([])
      expect.soft(withoutDebug(slim), name).toBeNull()
    }
  })

  it("is smaller by its debug sections, which are two thirds of an STM32 or AVR image", () => {
    const isXtensa = ({ full }: (typeof images)[number]) => parsed(full).machine === EM_XTENSA
    const [xtensa, others] = [images.filter(isXtensa), images.filter((i) => !isXtensa(i))]
    expect(Math.min(xtensa.length, others.length)).toBeGreaterThan(0)
    for (const { name, full, slim } of others) expect.soft(slim.length, name).toBeLessThan(full.length / 3)
    for (const { name, full, slim } of xtensa) {
      const debugBytes = [...elfSections(full)].filter(([section]) => section.startsWith(".debug_")).reduce((sum, [, data]) => sum + data.length, 0)
      const maxAlignmentPadding = 3 * elfSections(slim).size
      expect.soft(debugBytes, name).toBeGreaterThan(maxAlignmentPadding)
      expect.soft(full.length - slim.length, name).toBeGreaterThanOrEqual(debugBytes - maxAlignmentPadding)
    }
  })

  it("is not taken for the run image of another program", () => {
    expect(isWithoutDebug(images[0].slim, images[1].full)).toBe(false)
  })

  it("is not made of what is no ELF", () => {
    expect(withoutDebug(new TextEncoder().encode(":020000040800F2\n"))).toBeNull()
    expect(withoutDebug(new Uint8Array(0))).toBeNull()
  })
})

describe("debug information arriving on a running board", () => {
  it.each([
    ["an STM32", nucleoBlink, "nucleo-f429zi"],
    ["an Arduino Nano", nanoDimmer, "arduino-nano"],
    ["an ESP8266", espKnob, "nodemcu-devkit"],
  ] as const)("does not start the program of %s over, in this thread or in a worker", async (_, example, board) => {
    const full = readFileSync(join(PREBUILT_DIR, `${example.id}.U1.elf`))
    const doc = example.build(GRID)
    const id = doc.objects.find((o) => o.def === board)!.id
    const withImage = (image: Uint8Array) => ({ ...doc, objects: doc.objects.map((o) => (o.id === id ? { ...o, props: { ...o.props, firmware: "firmware.elf", firmwareData: Buffer.from(image).toString("base64") } } : o)) })
    for (const thread of ["this thread", "a worker"]) {
      const loop = new SimLoop()
      if (thread === "a worker") loop.spawnCore = () => spawnNodeCore()
      let clock = 0
      const run = (seconds: number) => {
        const end = clock + seconds * 1000
        while (clock < end) loop.advance((clock = Math.min(end, clock + 30)))
        return loop.snapshot()!.mcus[id]!
      }
      try {
        loop.setDoc(withImage(withoutDebug(full)!))
        loop.setParts(doc.parts)
        loop.setRunning(true)
        await vi.waitFor(() => expect(loop.booting, thread).toBe(false), { timeout: 10_000, interval: 10 })
        const before = run(1)
        loop.setDoc(withImage(full))
        const after = run(0.5)
        expect.soft(before.instructions, `${thread}: it runs without debug information`).toBeGreaterThan(1e5)
        expect.soft(after.running, thread).toBe(true)
        expect.soft(after.time, thread).toBeGreaterThan(before.time + 0.4)
        expect.soft(after.instructions, thread).toBeGreaterThan(before.instructions)
      } finally {
        loop.dispose()
      }
    }
  })
})
