import { getDef } from "@/schematic/registry"
import type { PlacedObject } from "@/schematic/types"
import { NOMINAL } from "@/sim/devices"
import type { HeldPins } from "@/sim/loop"
import type { Answer } from "./use-operating-point"

export type Note = { kind: "info" | "warning" | "error"; text: string }

/** As many names as a note takes, and how many more there are. */
const NAMED = 3

/** "U1", "U1 and U2", "U1, U2, U3 and 4 more". */
export function listed(names: readonly string[]): string {
  const said = names.length > NAMED + 1 ? [...names.slice(0, NAMED), `${names.length - NAMED} more`] : names
  return said.length < 2 ? (said[0] ?? "") : `${said.slice(0, -1).join(", ")} and ${said[said.length - 1]}`
}

const nameOf = (o: PlacedObject) => o.props?.ref || getDef(o.def)?.name || o.def

/** What of the bench an analysis takes as it is, or that its firmware has not set a pin yet. */
export function heldNote(held: HeldPins | null, objects: readonly PlacedObject[]): string | null {
  if (held) {
    const ids = new Set(Object.keys(held.pins).map((key) => key.slice(0, key.indexOf(":"))))
    const names = objects.filter((o) => ids.has(o.id)).map(nameOf)
    return names.length ? `${listed(names)} ${names.length === 1 ? "is held as it was" : "are held as they were"} at ${held.time.toFixed(3)} s.` : null
  }
  const boards = objects.filter((o) => getDef(o.def)?.chip && o.props?.firmwareData).map(nameOf)
  if (!boards.length) return null
  const [have, their] = boards.length === 1 ? ["has", "its"] : ["have", "their"]
  return `${listed(boards)} ${have} not run: ${their} pins are open. Run the bench and pause it first, and they are held as ${their} firmware has them.`
}

/** Sources a DC analysis holds still. */
export const stilledNote = (refs: readonly string[]) => (refs.length ? `${listed(refs)} ${refs.length === 1 ? "stands" : "stand"} still: a sine at its offset, a pulse at its low level.` : null)

const temperatureNote = (celsius = NOMINAL) => (celsius === NOMINAL ? null : `At ${celsius} °C, as set in the Graph tab.`)

/** What there is to know about an operating point besides its values, what weighs most first. */
export function operatingPointNotes(answer: Answer, objects: readonly PlacedObject[]): Note[] {
  if ("error" in answer) return [{ kind: "error", text: `The calculation broke off: ${answer.error}` }]
  const { state, busy, stilled, warnings } = answer.point
  const out: Note[] = []
  if (state === "unsolved") out.push({ kind: "error", text: "The solver found no solution." })
  if (state === "restless") out.push({ kind: "warning", text: `Never comes to rest${busy.length ? `: ${listed(busy)} ${busy.length === 1 ? "keeps" : "keep"} switching` : ""}. What moves with it reads “varies”.` })
  for (const w of warnings) out.push({ kind: "warning", text: `${w.ref} would burn out: ${w.reason}` })
  for (const text of [temperatureNote(answer.celsius), stilledNote(stilled), heldNote(answer.held, objects)]) if (text) out.push({ kind: "info", text })
  return out
}
