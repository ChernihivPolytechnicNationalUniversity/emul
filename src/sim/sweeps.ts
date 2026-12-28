import { getDef } from "@/schematic/registry"
import type { ComponentDef, ModelElement, PlacedObject, PropField } from "@/schematic/types"
import { joinValue, parseValue } from "./units"

type Props = Record<string, string>
type Part = { objects: string[]; name: string; def: ComponentDef; model: readonly ModelElement[]; props: Props }

/** The parts that do something in a circuit; the power symbols that say the same are one supply. */
function partsOf(objects: readonly PlacedObject[]): Part[] {
  const rails = new Map<string, Part>()
  return objects.flatMap((obj) => {
    const def = getDef(obj.def)
    if (!def?.model) return []
    const props: Props = { ...def.defaults, ...obj.props }
    const rail = def.prefix || props.ref ? null : JSON.stringify([def.id, ...(def.fields ?? []).map((f) => props[f.key])])
    const same = rail && rails.get(rail)
    if (same) {
      same.objects.push(obj.id)
      return []
    }
    const part: Part = { objects: [obj.id], name: props.ref || (rail && props.value) || def.name, def, model: def.model, props }
    if (rail) rails.set(rail, part)
    return [part]
  })
}

/** A source whose signal an AC analysis can have for its input: "G1", an "AC source". */
export type AcInput = {
  /** The part, or every power symbol of one name. */
  objects: string[]
  name: string
  kind: string
}

const isSource = (el: ModelElement) => el.kind === "V" || el.kind === "BAT"
/** Makers of a signal come first, a sine's before a pulse's, and what supplies the circuit last. */
const rank = ({ def, model }: Part) => (model.some((el) => el.kind === "V" && el.shape === "pulse") ? 1 : model.some((el) => el.kind === "V" && el.amplitude) ? 0 : def.prefix ? 2 : 3)

/** The parts that are a source and nothing else, in the order one mostly wants them for an input. */
export function acInputs(objects: readonly PlacedObject[]): AcInput[] {
  const sources = partsOf(objects).filter(({ model }) => model.some(isSource) && model.every((el) => isSource(el) || el.kind === "R" || el.kind === "GND"))
  return sources.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, "en", { numeric: true })).map(({ objects, name, def }) => ({ objects, name, kind: def.name }))
}

/**
 * The settings of parts a DC sweep can take through a range: a source's voltage, a resistance, and
 * the sliders (a wiper, a battery's charge). They are the ones that change nothing in the circuit
 * but the values of its sources, resistors and batteries (`Engine.retune`): it stays the circuit it
 * was, and each point of a sweep is solved from the one before.
 */
export type SweepOption = {
  /** The part, or every power symbol of one name: they are one supply. */
  objects: string[]
  /** "R1", "+5V". */
  name: string
  field: Extract<PropField, { type: "quantity" | "range" }>
  /** What it is set to; NaN when it says nothing. */
  value: number
}

export const fieldText = (field: SweepOption["field"], value: number) => (field.type === "range" ? String(value) : joinValue(String(value), "", field.unit))
export const fieldValue = (field: SweepOption["field"], text = "") => (field.type === "range" ? (text === "" ? NaN : Number(text)) : parseValue(text))

export function sweepOptions(objects: readonly PlacedObject[]): SweepOption[] {
  return partsOf(objects).flatMap(({ objects, name, def, model, props }) =>
    (def.fields ?? []).flatMap((field): SweepOption[] => {
      if (field.type !== "range" && !(field.type === "quantity" && (field.unit === "V" || field.unit === "Ω"))) return []
      const value = fieldValue(field, props[field.key])
      return tunes(model, props, field, value) ? [{ objects, name, field, value }] : []
    }),
  )
}

/** Whether another value of the field changes values a sweep can change, and no others. */
function tunes(model: readonly ModelElement[], props: Props, field: SweepOption["field"], value: number): boolean {
  const other = field.type === "range" ? (value === field.max ? field.min : field.max) : value ? 2 * value : 1
  const next = { ...props, [field.key]: fieldText(field, other) }
  let changed = false
  for (const el of model) {
    const [was, is] = [atRest(el, props), atRest(el, next)]
    if (JSON.stringify(was.fixed) !== JSON.stringify(is.fixed)) return false
    if (JSON.stringify(was.tuned) === JSON.stringify(is.tuned) || leadsNowhere(model, el)) continue
    // "Rated voltage" and the like say something about a resistor in volts.
    if (field.type === "quantity" && el.kind !== (field.unit === "V" ? "V" : "R")) return false
    changed = true
  }
  return changed
}

/** An element's values with the part's settings filled in: those a sweep can change, and those that must stay. What a circuit at rest does not see is neither. */
function atRest(el: ModelElement, props: Props): { tuned: unknown; fixed: unknown } {
  if (el.kind === "C" || el.kind === "L") return { tuned: null, fixed: null }
  if (el.kind === "V") return { tuned: filled(el.value, props), fixed: null }
  if (el.kind === "R" && !el.live && !el.ptc) return { tuned: filled(el.value, props), fixed: null }
  if (el.kind === "BAT") return { tuned: filled([el.soc, el.temp], props), fixed: filled({ ...el, soc: null, temp: null, limits: null }, props) }
  return { tuned: null, fixed: filled(el, props) }
}

function filled(x: unknown, props: Props): unknown {
  if (typeof x === "function") return (x as (props: Props) => unknown)(props)
  if (typeof x === "string") return x.replace(/\{(\w+)\}/g, (_, key: string) => props[key] ?? "")
  if (Array.isArray(x)) return x.map((y) => filled(y, props))
  if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([key, y]) => [key, filled(y, props)]))
  return x
}

/** A resistor inside a part that leads only to its capacitors (an ESR): no direct current takes it. */
function leadsNowhere(model: readonly ModelElement[], el: ModelElement): boolean {
  if (el.kind !== "R") return false
  return [el.a, el.b].some((node) => node.startsWith("$") && model.every((e) => e === el || e.kind === "C" || !Object.values(e).includes(node)))
}
