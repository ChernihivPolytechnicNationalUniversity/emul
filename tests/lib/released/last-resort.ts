import { SCHEMATIC_VERSION, stamped } from "@/schematic/migrate"
import { boardsAsLaidOut, LADDER, type Effort } from "@/schematic/migrate-boards"
import { withLibrary } from "@/schematic/registry"
import type { Schematic } from "@/schematic/types"
import { inNormalForm } from "@/schematic/wire-edits"
import type { SchematicCode } from "./code"
import type { Saved } from "./documents"
import { COUNTED_LOOKS, THROUGH_A_PART } from "./findings"

const OUT_OF_STATES: Partial<Effort> = { ladder: [LADDER.asItStands], statesFor: () => 0 }

const NOT_ASKED_HERE = new Set(["set in a row beside the drawing", "rewired part not listed", "wire colour lost", "wire colour changed", ...COUNTED_LOOKS, THROUGH_A_PART, "moved far", "moved though far from any board", "wire redrawn though far from any board"])

export const isAskedOfTheLastResort = (property: string) => !NOT_ASKED_HERE.has(property)

export const isBeforeTheBoardsMoved = (saved: Saved) => saved.version === SCHEMATIC_VERSION - 1

export function withoutTheSearch(current: SchematicCode): SchematicCode & { setOut: () => number } {
  let setOut = 0
  const upgraded = (doc: Schematic & { version?: number }) => {
    if (!isBeforeTheBoardsMoved(doc as Saved)) return current.upgraded(doc)
    return withLibrary(doc.library, () => {
      const made = boardsAsLaidOut(doc, OUT_OF_STATES)
      setOut += made.setOut.length ? 1 : 0
      return { doc: stamped(inNormalForm(made.doc)), notes: made.notes, rewired: [] }
    })
  }
  return { ...current, upgraded: upgraded as SchematicCode["upgraded"], setOut: () => setOut }
}
