import { getPin } from "./registry"
import type { ComponentDef, PinDef } from "./types"
import { isWireColor, wireColorVar, type WireColorKey } from "./wire-colors"

/**
 * A part's own jumper wires, as on a breadboard: each joins two of its pins and nothing else, the
 * holes it lies across included. They are kept in the prop `jumpers` ("A7 A12 red, T+3 B3 red"),
 * so they are the part's, as its strips are: they move, turn and resize with it, and draw on it,
 * under the parts that stand on it. A part that takes them says so with `ComponentDef.jumpers`.
 */
export const JUMPERS = "jumpers"

export type Jumper = { readonly a: string; readonly b: string; readonly color: WireColorKey }

/**
 * A jumper's measures in cells: the insulation's width, the bare lead from its end down into the
 * hole and the lead's gauge, the rim that keeps a white jumper on a white board and a black one on
 * a dark board in sight, the reach of a press on the wire and on an end, and the holes it hides
 * (those within `covers` of its line: the ones it lies across).
 */
export const JUMPER = { width: 0.3, tip: 0.3, lead: 0.1, rim: 0.07, hit: 0.6, end: 0.42, halo: 0.34, covers: 0.3 } as const

/**
 * A jumper's colour is its insulation's, the same in either theme: black stays black on a dark
 * board (its rim keeps it in sight), where a schematic wire's "black" is the ink and turns light.
 */
const FIXED_INK: Partial<Record<WireColorKey, string>> = { black: "#262626", white: "#f4f4f5" }

export const jumperInk = (color: WireColorKey, theme: (color: WireColorKey) => string = wireColorVar): string => FIXED_INK[color] ?? theme(color)

/** The jumpers a prop lists, malformed entries skipped (a missing colour is green). */
export function parseJumpers(text: string | undefined): Jumper[] {
  if (!text) return []
  const out: Jumper[] = []
  for (const item of text.split(",")) {
    const [a, b, color] = item.trim().split(/\s+/)
    if (!a || !b || a === b) continue
    out.push({ a, b, color: isWireColor(color) ? color : "green" })
  }
  return out
}

export const formatJumpers = (list: readonly Jumper[]): string => list.map((j) => `${j.a} ${j.b} ${j.color}`).join(", ")

export type PlacedJumper = { readonly jumper: Jumper; readonly index: number; readonly a: PinDef; readonly b: PinDef }

/**
 * The jumpers on a part as it is: both ends on pins it has. A breadboard made shorter keeps the
 * others in its props, off the board, for when it is made longer again; `index` is the place in
 * the prop's list.
 */
export function jumpersOn(def: ComponentDef, props: Readonly<Record<string, string>> | undefined): PlacedJumper[] {
  if (!def.jumpers) return []
  const out: PlacedJumper[] = []
  parseJumpers(props?.[JUMPERS]).forEach((jumper, index) => {
    const a = getPin(def, jumper.a)
    const b = getPin(def, jumper.b)
    if (a && b) out.push({ jumper, index, a, b })
  })
  return out
}

/** Kit colours by length in holes, as a jumper-wire box sorts them; rails keep red and black. */
const BY_LENGTH: readonly WireColorKey[] = ["orange", "yellow", "green", "blue", "violet", "grey", "white", "brown"]

/** The colour a new jumper takes: red from a + rail, black from a − rail, otherwise by its length. */
export function jumperColor(def: ComponentDef, a: string, b: string): WireColorKey {
  const from = getPin(def, a)
  const to = getPin(def, b)
  if (!from || !to) return "green"
  if (from.kind === "gnd" || to.kind === "gnd") return "black"
  if (from.kind === "power" || to.kind === "power") return "red"
  const holes = Math.max(1, Math.round(Math.hypot(from.x - to.x, from.y - to.y)))
  return BY_LENGTH[(holes - 1) % BY_LENGTH.length]
}

/** The list with a jumper between `a` and `b` added: none when one already joins them, or either is no pin. */
export function withJumper(def: ComponentDef, text: string | undefined, a: string, b: string, color?: WireColorKey): string | null {
  if (a === b || !getPin(def, a) || !getPin(def, b)) return null
  const list = parseJumpers(text)
  if (list.some((j) => (j.a === a && j.b === b) || (j.a === b && j.b === a))) return null
  return formatJumpers([...list, { a, b, color: color ?? jumperColor(def, a, b) }])
}

/** The list with the jumper at `index` changed, or taken out when `next` is null. */
export function withJumperAt(text: string | undefined, index: number, next: Jumper | null): string {
  const list = parseJumpers(text)
  if (index < 0 || index >= list.length) return formatJumpers(list)
  return formatJumpers(next ? list.map((j, i) => (i === index ? next : j)) : list.filter((_, i) => i !== index))
}
