import { pinNames } from "@/schematic/code/pin-names"
import { PART_FILES } from "@/schematic/parts"

export const PART_PINS_PATH = "src/schematic/code/part-pins.gen.ts"

export async function partPinsSource(): Promise<string> {
  const lines: string[] = []
  for (const load of Object.values(PART_FILES)) for (const def of (await load()).defs) {
    if (def.retired) continue
    const names = [...pinNames(def).keys()].map((name) => JSON.stringify(name))
    lines.push(`  ${JSON.stringify(def.id)}: ${names.join(" | ") || "never"}`)
  }
  return ["// Written by `pnpm catalogue` from the parts' files: do not edit by hand.", "export type PartPins = {", ...lines, "}", ""].join("\n")
}
