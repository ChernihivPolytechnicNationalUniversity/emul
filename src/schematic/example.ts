import type { OptLevel } from "emul-shared/source"
import { circuit, type Circuit } from "./code/circuit"
import type { CheckedDesign } from "./code/design"
import { draw } from "./code/draw"
import type { Icon } from "./icons"
import type { ProjectLoader } from "./projects"
import type { Schematic } from "./types"

type Description = {
  id: string
  name: string
  description: string
  icon: Icon
  opens?: "browser"
  projects?: { ref: string; load: ProjectLoader; opt?: OptLevel }[]
}

export type Example = Description & {
  design: () => CheckedDesign
  build: (grid: number) => Schematic
}

export function example({ circuit: write, ...description }: Description & { circuit(c: Circuit): void }): Example {
  const design = () => circuit(description.id, write)
  return { ...description, design, build: (grid) => draw(design(), grid) }
}
