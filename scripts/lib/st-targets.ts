import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

export const TARGETS_DIR = join(import.meta.dirname, "..", "..", "backend", "worker", "targets")

export type StTarget = { target: string; family: string; deviceHeader: string; coreHeader: string }

export function stTargets(): StTarget[] {
  return readdirSync(TARGETS_DIR).flatMap((target) => {
    const file = join(TARGETS_DIR, target, "target.json")
    if (!existsSync(file)) return []
    const spec = JSON.parse(readFileSync(file, "utf8")) as { family?: string; cpu?: string[]; defines?: string[] }
    if (!spec.family) return []
    const device = spec.defines?.map((d) => /^-D(STM32\w+)$/.exec(d)?.[1]).find(Boolean)
    const core = spec.cpu?.map((c) => /^-mcpu=cortex-(m\d+)$/.exec(c)?.[1]).find(Boolean)
    if (!device || !core) throw new Error(`${file} names no STM32 device or no Cortex-M core`)
    return [{ target, family: spec.family, deviceHeader: `${device.toLowerCase()}.h`, coreHeader: `core_c${core}.h` }]
  })
}
