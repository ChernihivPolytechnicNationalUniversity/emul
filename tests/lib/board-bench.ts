import { readFileSync } from "node:fs"
import { join } from "node:path"
import { runtimeProblems } from "@/components/explorer/problems"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey, type PartState } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"

/** One board on a sheet with a program of `tests/data/<folder>`, or one given as bytes, and what can be seen of it from outside. */
export function boardBench(def: string, folder: string, image?: string | Uint8Array, name = "program.bin") {
  const b = builder(GRID)
  const data = typeof image === "string" ? readFileSync(join(import.meta.dirname, "../data", folder, image)) : image
  const props = data ? { firmware: typeof image === "string" ? image : name, firmwareData: Buffer.from(data).toString("base64") } : undefined
  const board = b.place(def, 0, 0, props)
  const loop = new SimLoop()
  let clock = 0
  const start = () => {
    loop.setDoc(b.doc)
    loop.setParts(b.doc.parts)
    loop.setRunning(true)
    loop.advance(clock)
  }
  const run = (seconds: number, each: () => void = () => {}) => {
    for (const end = clock + seconds * 1000; clock < end; ) {
      loop.advance((clock += 10))
      each()
    }
    return loop.snapshot()!
  }
  const set = (part: string, state: PartState) => {
    b.doc.parts[partKey(board.id, part)] = state
    loop.setParts({ ...b.doc.parts })
  }
  const volts = (id: string) => loop.snapshot()!.pinVoltage[pinKey(board.id, id)]!
  const lit = (led = "LED") => !!loop.snapshot()!.parts[partKey(board.id, led)]?.on
  const mcu = () => loop.snapshot()!.mcus[board.id]
  const problems = () => {
    const { converged, damage, mcus } = loop.snapshot()!
    return runtimeProblems(b.doc.objects, { live: true, converged, damage, mcu: (id) => mcus[id] }).map((p) => `${p.severity}: ${p.title}`)
  }
  return { ...b, board, loop, start, run, set, volts, lit, mcu, problems }
}
