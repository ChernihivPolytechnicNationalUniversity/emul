/** @module-tag needs-stm32 */
/**
 * An Olimex STM32-H405's DISC circuit on the bench: PC11 low turns Q4 on and R20 (1.5 kΩ) pulls D+
 * up from outside the chip. firmware/stm32/olimex-disc does only that and never starts the OTG
 * core, so the PC sees a full-speed device connect and then answer nothing — Windows' "Device
 * Descriptor Request Failed" — and the Computer tab says why. With PC11 left alone (a blink), R26
 * keeps Q3 on, Q4 off: no pull-up, no device.
 */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { spawnNodeCore } from "../../scripts/lib/core-threads"
import { FIRMWARE } from "../lib/firmware"

function elf(name: string) {
  const path = join(FIRMWARE, "stm32", "build", name)
  if (!existsSync(path)) throw new Error(`${path} is missing — build it with \`pnpm firmware-stm32\``)
  return readFileSync(path).toString("base64")
}

function bench(image: string, workers: boolean) {
  const b = builder(GRID)
  const u = b.place("olimex-stm32-h405", 0, 0, { firmware: image, firmwareData: elf(image) })
  const loop = new SimLoop()
  if (workers) loop.spawnCore = () => spawnNodeCore()
  loop.setDoc(b.doc)
  loop.setParts({ ...b.doc.parts })
  loop.setRunning(true)
  let clock = 0
  let snap: Snapshot | null = null
  const advance = async (seconds: number) => {
    const end = clock + seconds * 1000
    while (clock < end - 1e-9) {
      clock = Math.min(end, clock + 10)
      loop.advance(clock)
      if (workers) await new Promise((r) => setTimeout(r, 0))
      snap = loop.snapshot()
    }
  }
  return { loop, advance, usb: () => snap?.mcus[u.id]?.usb, dp: () => snap?.mcus[u.id] }
}

describe.each([
  ["this thread", false],
  ["a worker thread", true],
])("Olimex H405 DISC pull-up, the core in %s", (_, workers) => {
  const disc = bench("olimex-disc.elf", workers)
  afterAll(() => disc.loop.setRunning(false))

  it("PC11 low pulls D+ up from the board: the PC sees a device that never answers, and why", async () => {
    await disc.advance(1.5)
    const usb = disc.usb()
    expect.soft(usb?.pulledUp, JSON.stringify(usb)).toBe(true)
    expect.soft(usb?.state).toBe("failed")
    expect.soft(usb?.failure?.windows).toMatch(/Device Descriptor Request Failed/)
    expect.soft(usb?.problems.join("\n")).toMatch(/The board pulls D\+ up \(PA12 at [23]\.\d V\) but the OTG FS core is not running/)
  })
})
