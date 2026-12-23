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
  /**
   * Source projects for the boards with these designators; the student compiles them. `opt`
   * for a program that needs its speed: the editor's own default (-O0) is for stepping through.
   */
  projects?: { ref: string; load: ProjectLoader; opt?: OptLevel }[]
}

export type Example = Description & {
  design: () => CheckedDesign
  /** Builds the document; positions are in grid cells and scaled by `grid`. */
  build: (grid: number) => Schematic
}

export function example({ circuit: write, ...description }: Description & { circuit(c: Circuit): void }): Example {
  const design = () => circuit(description.id, write)
  return { ...description, design, build: (grid) => draw(design(), grid) }
}
