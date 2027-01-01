import type { OptLevel } from "emul-shared/source"
import { boardEnd, DEFAULT_NETWORK, withCable } from "@/net/doc"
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
  /** The board an Ethernet cable joins to the router. */
  cabled?: string
  /** `image` names a ready file of site/public/firmware for a board the build service has no compiler for. */
  projects?: { ref: string; load: ProjectLoader; opt?: OptLevel; image?: string }[]
}

export type Example = Description & {
  design: () => CheckedDesign
  build: (grid: number) => Schematic
}

export function example({ circuit: write, ...description }: Description & { circuit(c: Circuit): void }): Example {
  const design = () => circuit(description.id, write)
  const build = (grid: number) => {
    const doc = draw(design(), grid)
    const board = description.cabled && doc.objects.find((o) => o.props?.ref === description.cabled)
    if (board) doc.network = withCable(DEFAULT_NETWORK, { id: "cable-2", a: "router", b: boardEnd(board.id) })
    return doc
  }
  return { ...description, design, build }
}
