import { closeSync, constants, openSync, statSync, writeSync } from "node:fs"
import { languageOf } from "emul-shared/languages"
import { isPicTarget, type ArduinoBoard, type SourceFile, type Target } from "emul-shared/source"
import { hasPreparedCore } from "./prepared-core.ts"
import { coreFor, librariesFor } from "./arduino.ts"

const STEPS = "/job/steps"
const EVERY_MS = 300
const BLOCK = 512
const CODE = /\.(c|cc|cpp|s)$/i

let total = 0
export const expectSteps = (steps: number) => {
  total = steps
}

export async function stepsOf(target: Target, files: SourceFile[], board: ArduinoBoard = "nano"): Promise<number> {
  const own = files.filter((f) => CODE.test(f.path)).length
  if (languageOf(files) !== "arduino") return own + (isPicTarget(target) ? 1 : 0)
  if (hasPreparedCore(target)) return 2 * (own + 1)
  const libraries = await librariesFor(files.map((f) => f.content))
  return own + 1 + libraries.reduce((sum, l) => sum + l.sources.length, 0) + (await coreFor(board)).sources.length
}

export const percentOf = (done: number, all: number) => (all > 1 && done > 0 ? Math.min(99, Math.floor((100 * (done - 1)) / all)) : null)

/** The machine has no network: it tells how far it is in a block past the end of its result. */
export function reportSteps(disk: string, at: number): () => void {
  const fd = openSync(disk, constants.O_WRONLY | constants.O_SYNC)
  const block = Buffer.alloc(BLOCK)
  const timer = setInterval(() => {
    const percent = percentOf(statSync(STEPS).size, total)
    if (percent === null || block[0] === percent + 1) return
    block[0] = percent + 1
    writeSync(fd, block, 0, BLOCK, at)
  }, EVERY_MS)
  return () => {
    clearInterval(timer)
    closeSync(fd)
  }
}
