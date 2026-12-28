import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { Example } from "@/schematic/examples"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey, type PartState } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { coreOn, variableOn } from "./core-on"
import { FIRMWARE } from "./firmware"

/** A board running the project it starts with, from the prebuilt image. */
export function startingProject(example: Example, def: string, parts: Record<string, PartState> = {}) {
  const doc = example.build(GRID)
  const board = doc.objects.find((o) => o.def === def)!
  for (const [part, state] of Object.entries(parts)) doc.parts[partKey(board.id, part)] = state
  board.props = { ...board.props, firmwareData: readFileSync(join(FIRMWARE, "prebuilt", `${example.id}.U1.elf`)).toString("base64") }
  const loop = new SimLoop()
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  let clock = 0
  return {
    core: () => coreOn(loop, board.id),
    byte: (name: string) => variableOn(loop, board.id, name, { bytes: 1 }),
    status: () => loop.snapshot()!.mcus[board.id],
    volts: (pin: string) => loop.snapshot()!.pinVoltage[pinKey(board.id, pin)]!,
    press(button: string, pressed: boolean) {
      doc.parts[partKey(board.id, button)] = { pressed }
      loop.setParts(doc.parts)
    },
    /** Times (s) the LED went from dark to lit over `seconds`, sampled every 5 ms. */
    onsets(led: string, seconds: number) {
      const out: number[] = []
      let was = false
      for (const end = clock + seconds * 1000; clock < end; ) {
        loop.advance((clock += 5))
        const on = !!loop.snapshot()!.parts[partKey(board.id, led)]?.on
        if (on && !was) out.push(clock / 1000)
        was = on
      }
      return out
    },
  }
}

export const periods = (times: number[]) => times.slice(1).map((t, i) => t - times[i])
